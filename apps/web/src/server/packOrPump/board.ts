// What the Pack or Pump job stores and what the screen is told from it. The job (`scripts/pack-or-pump-job.ts`) writes
// one file; the server that holds it answers `/api/pack-or-pump` from it.

import type { StoredBoard } from "./job";
import type { PackSide } from "./packSide";

export type PackOrPumpFile = {
  board: StoredBoard;
  /** Each pack's side, read from its listing at most once a day. */
  packs: { readAtSec: number; sides: { [code: string]: PackSide } };
};

/** The job runs every hour; a board older than a day and two hours means it has not been able to measure. */
export const STALE_AFTER_SEC = 26 * 3600;
/** Fewer coins than this read as noise, not bands. */
export const MIN_COINS = 30;

export type BoardView =
  | ({ state: "loaded" | "stale"; packs: PackOrPumpFile["packs"]["sides"] } & StoredBoard)
  | { state: "unavailable" };

export function boardView(file: unknown, nowSec: number): BoardView {
  const f = file as Partial<PackOrPumpFile> | undefined;
  const board = f?.board;
  if (typeof board !== "object" || typeof board?.coin?.coins !== "number" || board.coin.coins < MIN_COINS)
    return { state: "unavailable" };
  return {
    state: nowSec - board.computedAtSec > STALE_AFTER_SEC ? "stale" : "loaded",
    ...board,
    packs: f?.packs?.sides ?? {},
  };
}
