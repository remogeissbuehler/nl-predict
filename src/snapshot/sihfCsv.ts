import { parse } from "csv-parse/sync";
import { seasonFor } from "../domain/season.ts";
import type { Decision, Game, Team } from "../domain/types.ts";

/**
 * Readers for the SIHF Game Center schedule export (`/umbraco/GameCenter/League/ExportSchedule?format=Csv`,
 * `languageCode=de-CH`): one semicolon-separated row per Game of a Season, every phase and competition mixed in. The
 * export is undocumented, so the reader validates the columns and values it relies on and throws on anything unexpected.
 */

export class SihfCsvError extends Error {
  override name = "SihfCsvError";
}

function fail(message: string): never {
  throw new SihfCsvError(message);
}

/** The columns the reader uses, by their German header. */
const COLUMNS = {
  date: "Datum",
  time: "Zeit",
  home: "Home",
  away: "Away",
  score: "Resultat",
  decision: "OT/SO",
  status: "Status",
  id: "Id",
  phase: "Phase",
} as const;
type Column = keyof typeof COLUMNS;

/**
 * The export's rows as records keyed by header. A row whose field count differs from the header's, an unterminated
 * quote or a header missing a column the reader uses throws.
 */
function readRows(text: string): Record<string, string>[] {
  try {
    return parse(text, {
      delimiter: ";",
      bom: true,
      skip_empty_lines: true,
      trim: true,
      columns: (header: string[]) => {
        const missing = Object.values(COLUMNS).find((name) => !header.includes(name));
        if (missing) fail(`schedule export has no ${missing} column (header: ${header.join(";")})`);
        return header;
      },
    });
  } catch (error) {
    if (error instanceof SihfCsvError) throw error;
    fail(`schedule export is not valid CSV: ${(error as Error).message}`);
  }
}

const REGULAR_SEASON = "Regular Season";

/** The status of a Game with a final score. */
const FINISHED = "Ende";
/**
 * Statuses known to mean no final score yet: scheduled, and called off. Any other status (a Game in progress, say, whose
 * wording the export has not shown yet) also leaves the Game without a result, but is reported, so a refresh never fails
 * on it and the next one picks the result up once the status turns final.
 */
const UNFINISHED = new Set(["Wie geplant", "Abgesagt"]);

const DECISIONS: Record<string, Decision> = { "": "regulation", OT: "OT", SO: "SO" };

/**
 * National League teams by the name the export uses. The export carries no team ids or acronyms, so they come from here;
 * the ids are SIHF's own, as the earlier data API gave them, which keeps `data/starting-ratings.json` and past snapshots
 * matching. A team the export names that is missing here is refused, so a promotion or a renaming fails loudly until it
 * is added.
 */
export const NATIONAL_LEAGUE_TEAMS: readonly Team[] = [
  { id: 102128, name: "EHC Biel-Bienne", acronym: "EHCB" },
  { id: 101149, name: "EHC Kloten", acronym: "EHCK" },
  { id: 101144, name: "EV Zug", acronym: "EVZ" },
  { id: 103138, name: "Fribourg-Gottéron", acronym: "FRI" },
  { id: 103140, name: "Genève-Servette HC", acronym: "GSHC" },
  { id: 103144, name: "HC Ajoie", acronym: "HCA" },
  { id: 101152, name: "HC Ambri-Piotta", acronym: "HCAP" },
  { id: 101151, name: "HC Davos", acronym: "HCD" },
  { id: 101150, name: "HC Lugano", acronym: "HCL" },
  { id: 103141, name: "Lausanne HC", acronym: "LHC" },
  { id: 102126, name: "SC Bern", acronym: "SCB" },
  { id: 101060, name: "SC Rapperswil-Jona Lakers", acronym: "SCRJ" },
  { id: 102127, name: "SCL Tigers", acronym: "SCL" },
  { id: 101139, name: "ZSC Lions", acronym: "ZSC" },
];

const zurichOffsetFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Zurich",
  timeZoneName: "longOffset",
});

/** The Europe/Zurich UTC offset at an instant, as +HH:MM. */
function zurichOffsetAt(time: number): string {
  const name = zurichOffsetFormatter.formatToParts(new Date(time)).find((part) => part.type === "timeZoneName")?.value;
  const match = name?.match(/^GMT([+-]\d{2}:\d{2})$/);
  return match ? match[1]! : "+00:00";
}

/** A Swiss local date (DD.MM.YYYY) and time (HH:MM) as ISO 8601 with the Swiss offset, e.g. 2026-09-15T19:45:00+02:00. */
export function swissStartTime(date: string, time: string): string {
  const dateMatch = date.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  const timeMatch = time.match(/^(\d{2}):(\d{2})$/);
  if (!dateMatch || !timeMatch) fail(`unexpected date or time ${JSON.stringify(`${date} ${time}`)}`);
  const local = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}T${timeMatch[1]}:${timeMatch[2]}:00`;
  // The offset at the local time read as UTC is off by an hour or two, which only matters within hours of a DST switch,
  // at night; re-reading it at the instant that offset gives settles it.
  const firstGuess = zurichOffsetAt(Date.parse(`${local}Z`));
  const offset = zurichOffsetAt(Date.parse(`${local}${firstGuess}`));
  return `${local}${offset}`;
}

function readScore(value: string, gameId: string): { homeGoals: number; awayGoals: number } {
  const match = value.match(/^(\d+):(\d+)$/);
  if (!match) fail(`game ${gameId}: finished without a score (${JSON.stringify(value)})`);
  return { homeGoals: Number(match[1]), awayGoals: Number(match[2]) };
}

/**
 * The Season's Regular Season Games and their teams, from the schedule export. The Season is identified by its
 * starting year, from the date of its first Regular Season Game. Rows of other phases (Exhibition Games, Play-In,
 * Playoffs, …) are skipped. A Game has a result only when its status is final; `unknownStatuses` lists the Games left
 * without one because of a status the reader doesn't know.
 */
export function readScheduleCsv(text: string, teamDirectory: readonly Team[] = NATIONAL_LEAGUE_TEAMS): {
  season: number;
  games: Game[];
  teams: Team[];
  unknownStatuses: { gameId: string; status: string }[];
} {
  const rows = readRows(text);
  const teamsByName = new Map(teamDirectory.map((team) => [team.name, team]));

  const games: Game[] = [];
  const teams = new Map<number, Team>();
  const unknownStatuses: { gameId: string; status: string }[] = [];
  for (const row of rows) {
    const cell = (column: Column) => row[COLUMNS[column]]!;
    if (cell("phase") !== REGULAR_SEASON) continue;

    const gameId = cell("id");
    if (!/^\d+$/.test(gameId)) fail(`unexpected game id ${JSON.stringify(gameId)}`);
    const team = (column: "home" | "away") => {
      const name = cell(column);
      return teamsByName.get(name) ?? fail(`game ${gameId}: unknown team ${JSON.stringify(name)}; add it to NATIONAL_LEAGUE_TEAMS`);
    };
    const home = team("home");
    const away = team("away");
    teams.set(home.id, home);
    teams.set(away.id, away);

    const game: Game = {
      id: gameId,
      startsAt: swissStartTime(cell("date"), cell("time")),
      homeTeamId: home.id,
      awayTeamId: away.id,
    };
    const status = cell("status");
    if (status === FINISHED) {
      const decision = DECISIONS[cell("decision")];
      if (!decision) fail(`game ${gameId}: unknown Decision ${JSON.stringify(cell("decision"))}`);
      game.result = { ...readScore(cell("score"), gameId), decision };
    } else if (!UNFINISHED.has(status)) {
      unknownStatuses.push({ gameId, status });
    }
    games.push(game);
  }

  if (games.length === 0) fail("schedule export has no Regular Season Games");
  const firstStart = Math.min(...games.map((game) => Date.parse(game.startsAt)));
  return { season: seasonFor(new Date(firstStart)), games, teams: [...teams.values()], unknownStatuses };
}
