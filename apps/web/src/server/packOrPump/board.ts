// What the Pack or Pump job stores and what the screen is told from it. The job (`scripts/pack-or-pump-job.ts`) writes
// one file; the server that holds it answers `/api/pack-or-pump` from it.

import type { StoredBoard } from "./job";
import type { PackSide } from "./packSide";

export type PackOrPumpFile = {
  board: StoredBoard;
  /** Each pack's side, read from its listing at most once a day. */
  packs: { readAtSec: number; sides: { [code: string]: PackSide } };
};

/** A board is dated at CoinGecko's last answer: over a day and two hours ago, the job has not been able to read it. */
export const STALE_AFTER_SEC = 26 * 3600;
/** Fewer coins than this read as noise, not bands. */
export const MIN_COINS = 30;

type Sides = PackOrPumpFile["packs"]["sides"];

/** The pack side is Kasor's own reading: it is told even when there are no coin numbers. */
export type BoardView =
  | ({ state: "loaded" | "stale"; packs: Sides; packsReadAtSec?: number } & StoredBoard)
  | { state: "unavailable"; packs: Sides; packsReadAtSec?: number };

export function boardView(file: unknown, nowSec: number): BoardView {
  const f = file as Partial<PackOrPumpFile> | undefined;
  const sides = typeof f?.packs?.sides === "object" && f.packs.sides !== null ? f.packs.sides : {};
  const readAt = f?.packs?.readAtSec;
  const packs = {
    packs: sides,
    ...(typeof readAt === "number" && readAt > 0 ? { packsReadAtSec: readAt } : {}),
  };
  const board = f?.board;
  if (typeof board !== "object" || typeof board?.coin?.coins !== "number" || board.coin.coins < MIN_COINS)
    return { state: "unavailable", ...packs };
  return {
    state: nowSec - board.computedAtSec > STALE_AFTER_SEC ? "stale" : "loaded",
    ...board,
    ...packs,
  };
}
