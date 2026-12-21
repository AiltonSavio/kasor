import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { SplitScore, SplitSummary } from "@/lib/packSplit/types";
import { openBoard } from "@/server/board";
import { splitsOnBoard } from "@/server/packSplit/board";
import { gradeSplit } from "./fixtures/pack-split";
import { bonk, split as evidence, monday, wif } from "./helpers/board";

const CARD = evidence().pulls[0].card;
const scored = (over: Partial<Extract<SplitScore, { scored: unknown }>["scored"]> = {}): SplitScore => ({
  scored: {
    mint: bonk,
    winner: wif,
    insuredValueCents: 3_500,
    order: "cc-order-1",
    delivery: "delivery-1",
    handover: "handover-1",
    ...over,
  },
});
const finished = (address: string, score: SplitScore, card = CARD): SplitSummary => ({
  ...gradeSplit({ address, outcome: { card, answer: 1 } }),
  score,
});

let dir: string;
let board: ReturnType<typeof openBoard>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "split-board-"));
  board = openBoard({ file: join(dir, "board.sqlite"), network: "devnet", now: () => monday });
});
afterEach(() => {
  board.close();
  rmSync(dir, { recursive: true });
});
function sweep(rows: SplitSummary[], landed: Record<string, number | Error>) {
  const asked: string[] = [];
  const alerts: unknown[][] = [];
  const tick = splitsOnBoard({
    network: "devnet",
    outcomes: { all: () => rows },
    board: () => board,
    landedAt: async (signature) => {
      asked.push(signature);
      const at = landed[signature];
      if (at instanceof Error) throw at;
      return at;
    },
    alert: (...said) => alerts.push(said),
  });
  return { tick, asked, alerts };
}

it("counts a scored Split once for its page's mint, dated by its handover, across ticks and restarts", async () => {
  const rows = [finished("split-1", scored())];
  const first = sweep(rows, { "handover-1": monday - 1_000 });
  await first.tick();
  await first.tick();
  await sweep(rows, { "handover-1": monday }).tick();
  expect(first.asked).toEqual(["handover-1"]);
  expect(board.week().rows).toEqual([]);
  expect(board.week(monday - 1).rows).toMatchObject([{ mint: bonk, total: 3_500, games: 1 }]);
  expect(board.delta("split-1", "split")).toMatchObject({ state: "scored", rows: [{ added: 3_500 }] });
});

it("never counts a reimbursed Split or one whose value is unverified", async () => {
  const s = sweep(
    [finished("split-1", { unscored: "reimbursed" }), finished("split-2", { unscored: "value-unverified" })],
    {},
  );
  await s.tick();
  expect(s.asked).toEqual([]);
  expect(board.week()).toMatchObject({ rows: [], pending: 0 });
});

it("waits for the handover to be final before counting", async () => {
  const landed: Record<string, number> = {};
  const s = sweep([finished("split-1", scored())], landed);
  await s.tick();
  expect(board.week().rows).toEqual([]);
  landed["handover-1"] = monday;
  await s.tick();
  expect(board.week().rows).toMatchObject([{ total: 3_500 }]);
});

it("says once that a Split cannot be counted, and still counts the next one", async () => {
  const s = sweep(
    [
      finished("split-1", scored()),
      finished("split-2", scored({ order: "cc-order-2", handover: "handover-2" })), // the same Card again
      finished("split-3", scored({ order: "cc-order-3", handover: "handover-3" }), wif),
    ],
    { "handover-1": monday, "handover-2": monday, "handover-3": monday },
  );
  await s.tick();
  await s.tick();
  expect(s.alerts).toEqual([["split-not-on-board", expect.objectContaining({ split: "split-2" })]]);
  expect(board.week().rows).toMatchObject([{ total: 7_000, games: 2 }]);
});

it("tries again after a chain read or a write that failed, says each once, and holds up no other Split", async () => {
  const landed: Record<string, number | Error> = { "handover-1": new Error("429"), "handover-2": monday };
  const s = sweep(
    [
      finished("split-1", scored()),
      finished("split-2", scored({ order: "cc-order-2", handover: "handover-2" }), wif),
    ],
    landed,
  );
  await s.tick();
  await s.tick();
  expect(s.alerts).toEqual([["split-not-on-board", { split: "split-1", error: "Error: 429" }]]);
  expect(board.week().rows).toMatchObject([{ games: 1 }]);
  landed["handover-1"] = monday;
  const record = board.record;
  board.record = () => {
    throw new Error("disk I/O error");
  };
  await s.tick();
  board.record = record;
  await s.tick();
  expect(s.alerts).toHaveLength(2);
  expect(board.week().rows).toMatchObject([{ games: 2, total: 7_000 }]);
});
