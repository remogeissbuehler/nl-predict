/**
 * Fetches the Season's Regular Season Games from the SIHF Game Center schedule export and writes the snapshot file.
 *
 *   npm run snapshot                          current Season → data/games.json
 *   npm run snapshot -- --season 2025         the 2025/26 Season
 *   npm run snapshot -- --out path/to.json    write somewhere else
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { buildSnapshot, snapshotChanged } from "../src/snapshot/buildSnapshot.ts";
import type { Snapshot } from "../src/domain/types.ts";
import { seasonFor, seasonLabel } from "../src/domain/season.ts";

const EXPORT = "https://www.sihf.ch/umbraco/GameCenter/League/ExportSchedule";
const USER_AGENT = "nl-predict/0.1 (National League standings projection)";

/** The schedule export of one Season (all phases, National League only), as CSV text. */
async function fetchScheduleCsv(season: number): Promise<string> {
  const params = new URLSearchParams({
    leagueId: "1",
    regionId: "1",
    format: "Csv",
    languageCode: "de-CH",
    // The export names a Season by its ending year.
    season: String(season + 1),
  });
  const response = await fetch(`${EXPORT}?${params}`, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`SIHF schedule export for ${seasonLabel(season)}: HTTP ${response.status}`);
  return response.text();
}

async function readPreviousSnapshot(path: string): Promise<Snapshot | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Snapshot;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

const { values } = parseArgs({
  options: {
    season: { type: "string" },
    out: { type: "string", default: "data/games.json" },
  },
});
const now = new Date();
const season = values.season ? Number(values.season) : seasonFor(now);
if (!Number.isInteger(season)) throw new Error(`--season must be the Season's starting year, got ${values.season}`);

console.log(`Fetching Season ${seasonLabel(season)}…`);
const previous = await readPreviousSnapshot(values.out);
const { snapshot, unknownStatuses } = buildSnapshot(await fetchScheduleCsv(season), now);
for (const { gameId, status } of unknownStatuses) console.warn(`Game ${gameId} has unknown status ${JSON.stringify(status)}; left without a result.`);
if (snapshot.season !== season) throw new Error(`asked SIHF for Season ${season} but got ${snapshot.season}`);

// Leave the file untouched when only the snapshot time would change, so a scheduled run with no news commits nothing.
if (previous && !snapshotChanged(previous, snapshot)) {
  console.log(`No changes since ${previous.snapshotAt}; left ${values.out} as it was.`);
  process.exit(0);
}

// Write to a temporary file first so a failed run never leaves a half-written snapshot.
const temporary = `${values.out}.tmp`;
await writeFile(temporary, `${JSON.stringify(snapshot, null, 1)}\n`);
await rename(temporary, values.out);

const played = snapshot.games.filter((game) => game.result).length;
console.log(`Wrote ${values.out}: ${snapshot.games.length} Games (${played} with a result), ${snapshot.teams.length} teams.`);
