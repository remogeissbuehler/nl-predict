import { describe, expect, it } from "vitest";
import { readScheduleCsv, SihfCsvError, swissStartTime } from "./sihfCsv.ts";
import recordedSchedule from "./__fixtures__/schedule-2027.csv?raw";

const HEADER = "Tag;Datum;Zeit;Home;Away;Resultat;Drittel;OT/SO;Status;Versch.;Stadion;Zus.;TV/Online;Id;Liga;Region;Phase";

/** A schedule export with the given rows after the real header. */
function schedule(...rows: string[]): string {
  return [HEADER, ...rows].join("\r\n") + "\r\n";
}

/** One Regular Season row; `fields` overrides the given columns. */
function row(fields: Partial<Record<"date" | "time" | "home" | "away" | "score" | "decision" | "status" | "id" | "phase", string>> = {}): string {
  const f = {
    date: "15.09.2026",
    time: "19:45",
    home: "HC Davos",
    away: "SCL Tigers",
    score: " 4:1",
    decision: "",
    status: "Ende",
    id: "20271105000003",
    phase: "Regular Season",
    ...fields,
  };
  return `Di;${f.date};${f.time};${f.home};${f.away};${f.score};;${f.decision};${f.status};False;VAT Arena, 7270 Davos-Platz GR;;MYSPORTS;${f.id};NL;CH;${f.phase}`;
}

describe("swissStartTime", () => {
  it("uses the summer offset in summer and the winter offset in winter", () => {
    expect(swissStartTime("15.09.2026", "19:45")).toBe("2026-09-15T19:45:00+02:00");
    expect(swissStartTime("24.11.2026", "19:45")).toBe("2026-11-24T19:45:00+01:00");
  });

  it("refuses a malformed date or time", () => {
    expect(() => swissStartTime("2026-09-15", "19:45")).toThrow(SihfCsvError);
    expect(() => swissStartTime("15.09.2026", "7 pm")).toThrow(SihfCsvError);
  });
});

describe("readScheduleCsv", () => {
  it("reads the recorded export's Regular Season Games, skipping other phases", () => {
    const { season, games, teams, unknownStatuses } = readScheduleCsv(recordedSchedule);
    expect(season).toBe(2026);
    expect(games.map((game) => game.id)).toEqual([
      "20271105000001",
      "20271105000002",
      "20271105000004",
      "20271105000168",
      "20271105000169",
      "20270009265106",
    ]);
    expect(teams.map((team) => team.acronym).sort()).toEqual(
      ["EHCB", "EHCK", "EVZ", "FRI", "HCA", "HCAP", "SCRJ"].sort(),
    );
    expect(unknownStatuses).toEqual([]);
  });

  it("parses regulation, OT and SO results with the final score", () => {
    const { games } = readScheduleCsv(recordedSchedule);
    const byId = new Map(games.map((game) => [game.id, game]));
    expect(byId.get("20271105000001")).toEqual({
      id: "20271105000001",
      startsAt: "2026-09-15T19:45:00+02:00",
      homeTeamId: 103144,
      awayTeamId: 101152,
      result: { homeGoals: 2, awayGoals: 3, decision: "SO" },
    });
    expect(byId.get("20271105000002")?.result).toEqual({ homeGoals: 4, awayGoals: 2, decision: "regulation" });
    expect(byId.get("20271105000004")?.result).toEqual({ homeGoals: 3, awayGoals: 4, decision: "OT" });
  });

  it("keeps scheduled and called-off Games without a result", () => {
    const { games } = readScheduleCsv(
      schedule(row({ status: "Wie geplant", score: "" }), row({ id: "20271105000009", status: "Abgesagt", score: "" })),
    );
    expect(games.map((game) => game.result)).toEqual([undefined, undefined]);
  });

  it("leaves a Game with an unknown status without a result and reports it", () => {
    const { games, unknownStatuses } = readScheduleCsv(schedule(row({ status: "2. Drittel", score: " 1:0" })));
    expect(games[0]?.result).toBeUndefined();
    expect(unknownStatuses).toEqual([{ gameId: "20271105000003", status: "2. Drittel" }]);
  });

  it("names the Season by the year its Regular Season starts, even when read in the spring", () => {
    const { season } = readScheduleCsv(
      schedule(row(), row({ id: "20271105000300", date: "05.03.2027", status: "Wie geplant", score: "" })),
    );
    expect(season).toBe(2026);
  });

  it("refuses a finished Game with an unknown Decision", () => {
    expect(() => readScheduleCsv(schedule(row({ decision: "PEN" })))).toThrow(/unknown Decision/);
  });

  it("refuses a finished Game without a score", () => {
    expect(() => readScheduleCsv(schedule(row({ score: "" })))).toThrow(/without a score/);
  });

  it("refuses a team it has no id for", () => {
    expect(() => readScheduleCsv(schedule(row({ home: "EHC Olten" })))).toThrow(/unknown team "EHC Olten"/);
  });

  it("refuses an export missing a column it relies on", () => {
    expect(() => readScheduleCsv(HEADER.replace("OT/SO", "Entscheid") + "\r\n" + row())).toThrow(/no OT\/SO column/);
  });

  it("refuses a row whose field count doesn't match the header", () => {
    expect(() => readScheduleCsv(schedule(row() + ";extra"))).toThrow(SihfCsvError);
  });

  it("reads quoted fields holding the delimiter", () => {
    const quoted = row().replace("VAT Arena, 7270 Davos-Platz GR", '"VAT Arena; Davos"');
    expect(readScheduleCsv(schedule(quoted)).games).toHaveLength(1);
  });

  it("refuses an unterminated quoted field", () => {
    expect(() => readScheduleCsv(schedule(row().replace("VAT Arena", '"VAT Arena')))).toThrow(SihfCsvError);
  });

  it("refuses an export without Regular Season Games", () => {
    expect(() => readScheduleCsv(schedule(row({ phase: "Exhibition Games" })))).toThrow(/no Regular Season Games/);
  });
});
