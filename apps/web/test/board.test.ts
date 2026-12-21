import { expect, it } from "vitest";
import { board, type GameEvidence } from "@/lib/games/board";
import { bonk, monday, room, wif } from "./helpers/board";

const read = (...games: GameEvidence[]) => board(games, "devnet", monday);
it("adds both original pulls once for one mint or a public pair", () => {
  const g = room();
  expect(read(g).delta("a")?.rows).toMatchObject([
    { mint: wif, added: 4600, total: 4600, rank: 1 },
    { mint: bonk, added: 1800, total: 1800, rank: 2 },
  ]);
  g.pulls[1].mint = bonk;
  expect(read(g).week.rows).toEqual([{ mint: bonk, symbol: "BONK", total: 6400, games: 1, rank: 1 }]);
  expect(read(g).delta("a")?.rows[0].added).toBe(6400);
});
it.each([null, -1, 4.5, 4500, NaN, Infinity])(
  "holds both Seats for unknown or mismatched cents %s",
  (value) => {
    const g = room();
    g.pulls[1].insuredCents = value;
    expect(read(g).week).toMatchObject({ pending: 1, rows: [] });
    expect(read(g).delta("a")).toMatchObject({ state: "pending", rows: [] });
  },
);
it("requires two distinct verified pulls and a final handover", () => {
  const g = room();
  const [a, b] = g.pulls;
  for (const pulls of [
    [a],
    [a, a],
    [a, { ...b, order: a.order }],
    [a, { ...b, card: a.card }],
    [a, { ...b, state: "pending" as const }],
    [a, { ...b, checkedCents: null }],
    [a, { ...b, mint: "WIF" }],
  ])
    expect(read({ ...g, pulls }).week).toMatchObject({ pending: 1, rows: [] });
  expect(read({ ...g, handoverMs: null }).week).toMatchObject({ pending: 1, rows: [] });
});
it.each(["failed", "compensated", "unwound"] as const)("keeps %s rooms at zero", (state) => {
  const g = room();
  if (state === "unwound") g.unwound = true;
  else g.pulls[1].state = state;
  expect(read(g, room()).delta("a")).toMatchObject({ state: "zero", reason: state, rows: [] });
});
it("credits original Battle Seats even with one recipient", () => {
  const game = { ...room(), kind: "battle" as const, recipients: [wif, wif] };
  expect(
    read(game)
      .delta("a", "battle")
      ?.rows.map((r) => [r.mint, r.added]),
  ).toEqual([
    [wif, 4600],
    [bonk, 1800],
  ]);
});
it("counts one Split Card only for a known winner", () => {
  const g = room();
  g.kind = "split";
  g.pulls.pop();
  expect(read(g, g).week.rows).toMatchObject([{ mint: bonk, total: 1800 }]);
  g.pulls[0].mint = null;
  expect(read(g).delta("a", "split")).toMatchObject({ state: "pending", reason: "unattributable" });
});
it("ignores retries, Buyback, transfers and changed values after scoring", () => {
  const g = room();
  const later = { ...room(), owner: wif, buyback: 100 };
  later.pulls[0].insuredCents = later.pulls[0].checkedCents = 8000;
  expect(read(g, g, later).week).toEqual(read(g).week);
  expect(read(g).contributions).toHaveLength(2);
});
it("reverses only this game once, even across stale retries", () => {
  const g = room(),
    other = room("b"),
    bad = { ...g, invalidated: true };
  expect(read(g, other, bad, bad, g).week).toEqual(read(other).week);
  expect(read(g, other).delta("a")?.rows[0]).toMatchObject({ added: 4600, total: 9200, rank: 1 });
});
it("uses Sunday chain time for Monday verification and starts a new week exactly at Monday UTC", () => {
  const sun = { ...room(), handoverMs: monday - 1000 };
  const waiting = { ...sun, pulls: [] };
  expect(read(waiting, sun, room("b")).week).toEqual(read(room("b")).week);
  expect(board([waiting, sun], "devnet", monday - 1).week).toMatchObject({
    end: monday,
    pending: 0,
    rows: [{ total: 4600 }, { total: 1800 }],
  });
});
it("shares ranks by total, breaks ties by mint and keeps matching symbols separate", () => {
  const a = room(),
    b = room("b");
  b.pulls[0].mint = wif;
  b.pulls[1].mint = bonk;
  const c = room("c");
  c.kind = "split";
  c.pulls.pop();
  c.pulls[0].mint = "11111111111111111111111111111111";
  expect(read(b, a, c).week.rows.map((r) => [r.rank, r.mint, r.total])).toEqual([
    [1, bonk, 6400],
    [1, wif, 6400],
    [3, c.pulls[0].mint, 1800],
  ]);
});
it("isolates network and kind, excludes fixtures and states pilot coverage", () => {
  const a = room(),
    b = room();
  b.network = "mainnet";
  b.pulls[1].mint = bonk;
  const games = [a, b, { ...room("x"), fixture: true }];
  expect(read(...games).week).toEqual(read(a).week);
  expect(board(games, "mainnet", monday).week.rows).toMatchObject([{ total: 6400 }]);
  expect(read(a, { ...room("second"), id: a.id, kind: "battle" }).week.rows[0].games).toBe(2);
  expect(read().week.coverage).toEqual({ mystery: true, battle: false, split: true });
});
it.each(["unwound", "failed", "compensated", "invalidated"] as const)(
  "makes %s final in either order",
  (state) => {
    const zero = room();
    if (state === "unwound" || state === "invalidated") zero[state] = true;
    else zero.pulls[1].state = state;
    for (const games of [
      [room(), zero, room()],
      [zero, room()],
    ])
      expect(read(...games).delta("a")).toMatchObject({ state: "zero", reason: state, rows: [] });
  },
);
it("counts a Card again when a later Pack holds it", () => {
  const second = room("b");
  second.pulls[1].card = room().pulls[0].card;
  expect(read(room(), second).week.rows).toMatchObject([
    { mint: wif, total: 9200, games: 2 },
    { mint: bonk, total: 3600, games: 2 },
  ]);
});
it("reserves each order across games and reversals", () => {
  const first = room(),
    second = room("b");
  second.pulls[1].order = first.pulls[0].order;
  expect(read(first, second).week).toEqual(read(first).week);
  expect(read(first, { ...first, invalidated: true }, second).week.rows).toEqual([]);
  expect(read({ ...first, handoverMs: monday - 1 }, second).week.rows).toEqual([]);
});
it.each(["mint", "order", "card"] as const)(
  "keeps the first pending %s through incomplete retries",
  (field) => {
    const pending = room(),
      changed = room();
    pending.pulls[0].state = "pending";
    changed.pulls[0][field] = field === "mint" ? wif : room("b").pulls[0][field];
    expect(read(pending, { ...pending, pulls: [] }, changed).week).toMatchObject({ pending: 1, rows: [] });
  },
);
it("scores a pending Split when the winner becomes known", () => {
  const g = room();
  g.kind = "split";
  g.pulls.pop();
  const missing = { ...g, pulls: [{ ...g.pulls[0], mint: null }] };
  expect(read(missing).week.pending).toBe(1);
  expect(read(missing, g).delta("a", "split")?.rows).toMatchObject([{ mint: bonk, added: 1800 }]);
});
it("keeps the same zero and handover week across terminal retries", () => {
  const failed = room();
  failed.pulls[0].state = "failed";
  const unwound = { ...room(), unwound: true, handoverMs: null, pulls: [] };
  expect(read(failed, unwound).delta("a")).toEqual(read(unwound, failed).delta("a"));
  expect(board([unwound, failed], "devnet", monday + 604800000).delta("a")).toBeUndefined();
});
