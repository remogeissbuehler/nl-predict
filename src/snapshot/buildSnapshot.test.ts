import { describe, expect, it } from "vitest";
import { buildSnapshot, snapshotChanged } from "./buildSnapshot.ts";
import type { Snapshot } from "../domain/types.ts";
import recordedSchedule from "./__fixtures__/schedule-2027.csv?raw";

const now = new Date("2026-11-26T02:00:00Z");

describe("buildSnapshot", () => {
  it("records the Season by its starting year and the snapshot time", () => {
    const { snapshot } = buildSnapshot(recordedSchedule, now);
    expect(snapshot.season).toBe(2026);
    expect(snapshot.snapshotAt).toBe("2026-11-26T02:00:00.000Z");
  });

  it("orders Games by scheduled start, then id", () => {
    const { snapshot } = buildSnapshot(recordedSchedule, now);
    const starts = snapshot.games.map((game) => Date.parse(game.startsAt));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(snapshot.games.slice(0, 3).map((game) => game.id)).toEqual([
      "20271105000001",
      "20271105000002",
      "20271105000004",
    ]);
  });

  it("collects each team once, ordered by name", () => {
    const { snapshot } = buildSnapshot(recordedSchedule, now);
    const names = snapshot.teams.map((team) => team.name);
    expect(names).toEqual([...new Set(names)].sort((a, b) => a.localeCompare(b)));
    expect(snapshot.teams.find((team) => team.name === "EV Zug")).toEqual({ id: 101144, name: "EV Zug", acronym: "EVZ" });
  });

  it("refuses an export listing a Game twice", () => {
    const lines = recordedSchedule.trimEnd().split(/\r?\n/);
    expect(() => buildSnapshot([...lines, lines.at(-1)].join("\r\n"), now)).toThrow(/listed twice/);
  });
});

describe("snapshotChanged", () => {
  const { snapshot } = buildSnapshot(recordedSchedule, now);

  it("is false when only the snapshot time differs", () => {
    expect(snapshotChanged(snapshot, { ...snapshot, snapshotAt: "2026-11-27T02:00:00.000Z" })).toBe(false);
  });

  it("is true when a Game gains a result", () => {
    const next: Snapshot = structuredClone(snapshot);
    next.games.find((game) => !game.result)!.result = { homeGoals: 1, awayGoals: 0, decision: "regulation" };
    expect(snapshotChanged(snapshot, next)).toBe(true);
  });

  it("is true when there is no previous snapshot", () => {
    expect(snapshotChanged(null, snapshot)).toBe(true);
  });
});
