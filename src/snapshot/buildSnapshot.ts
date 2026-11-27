import type { Snapshot } from "../domain/types.ts";
import { readScheduleCsv } from "./sihfCsv.ts";

/**
 * Builds a snapshot of the Season's Regular Season Games from the SIHF schedule export, which lists the whole Season in
 * one response. The export is authoritative: a Game it no longer lists drops out of the snapshot. Any unexpected
 * content throws, producing no snapshot. `unknownStatuses` lists Games left without a result because of a status the
 * reader doesn't know, for the caller to report.
 */
export function buildSnapshot(
  scheduleCsv: string,
  now: Date,
): { snapshot: Snapshot; unknownStatuses: { gameId: string; status: string }[] } {
  const { season, games, teams, unknownStatuses } = readScheduleCsv(scheduleCsv);
  const ids = new Set<string>();
  for (const game of games) {
    if (ids.has(game.id)) throw new Error(`game ${game.id} is listed twice`);
    ids.add(game.id);
  }
  return {
    snapshot: {
      season,
      snapshotAt: now.toISOString(),
      teams: [...teams].sort((a, b) => a.name.localeCompare(b.name)),
      games: [...games].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id)),
    },
    unknownStatuses,
  };
}

/** Whether a new snapshot holds anything the previous one doesn't, ignoring when each was taken. */
export function snapshotChanged(previous: Snapshot | null, next: Snapshot): boolean {
  if (!previous) return true;
  const withoutTime = ({ snapshotAt: _, ...rest }: Snapshot) => JSON.stringify(rest);
  return withoutTime(previous) !== withoutTime(next);
}
