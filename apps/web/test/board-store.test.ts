import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/games/board/route";
import { boardStore, openBoard } from "@/server/board";
import { bonk, monday, room, split, wif } from "./helpers/board";

const dir = mkdtempSync(join(tmpdir(), "board-"));
const file = join(dir, "board.sqlite");
const open = () => openBoard({ file, network: "devnet", now: () => monday });
afterEach(() => rmSync(file, { force: true }));

afterAll(() => rmSync(dir, { force: true, recursive: true }));
it("rebuilds from original pulls after replay, restart and late verification", () => {
  const store = open();
  const g = { ...room(), handoverMs: monday - 1000 };
  store.record({ ...g, pulls: [] });
  expect(store.week().pending).toBe(0);
  expect(store.week(monday - 1).pending).toBe(1);
  store.record(g);
  store.record(g);
  store.record(room());
  const week = store.week(monday - 1);
  expect(week.rows.map((r) => r.total)).toEqual([4600, 1800]);
  store.close();
  const again = open();
  again.record(g);
  expect(again.week(monday - 1)).toEqual(week);
  expect(again.delta("a")?.rows[0]).toMatchObject({ added: 4600, total: 4600 });
  expect(again.week().rows).toEqual([]);
  again.close();
});
it("keeps a reversal across restart and never subtracts another game", () => {
  const s = open();
  s.record(room());
  s.record(room("b"));
  const bad = { ...room(), invalidated: true };
  s.record(bad);
  s.record(bad);
  s.close();
  const again = open();
  again.record(room());
  expect(again.delta("a")?.reason).toBe("invalidated");
  expect(again.week().rows.map((r) => r.total)).toEqual([4600, 1800]);
  again.close();
});
it("refuses a differently stamped empty file, fixtures, other networks and uncovered modes", () => {
  const s = open();
  for (const patch of [
    { fixture: true },
    { kind: "battle" as const },
    { kind: "split" as const }, // two pulls: a Split has one Card
    { network: "mainnet" as const },
  ])
    expect(() => s.record({ ...room(), ...patch })).toThrow();
  expect(s.week().rows).toEqual([]);
  s.close();
  expect(() => openBoard({ file, network: "mainnet", now: () => monday })).toThrow(/devnet/);
});

it("publishes only weekly totals, keeping original order and Card evidence private", async () => {
  vi.stubEnv("BOARD_DB_FILE", file);
  vi.useFakeTimers();
  vi.setSystemTime(monday);
  const store = boardStore();
  try {
    store?.record(room());
    const data = await GET().json();
    expect(data.rows).toEqual([
      { mint: wif, symbol: "WIF", games: 1, total: 4600, rank: 1 },
      { mint: bonk, symbol: "BONK", games: 1, total: 1800, rank: 2 },
    ]);
    expect(JSON.stringify(data)).not.toMatch(/order|card|pulls/i);
  } finally {
    store?.close();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});
it("persists late compensation and rejects a scored replay after restart", () => {
  const s = open();
  s.record(room());
  const zero = room();
  zero.pulls[0].state = "compensated";
  s.record(zero);
  s.close();
  const again = open();
  try {
    again.record(room());
    expect(again.week().rows).toEqual([]);
  } finally {
    again.close();
  }
});
it("refuses a reused order after reversal and rolls back the whole game", () => {
  const s = open();
  s.record(room());
  s.record({ ...room(), invalidated: true });
  s.close();
  const again = open(),
    other = room("b");
  other.pulls[1].order = room().pulls[0].order;
  try {
    expect(() => again.record(other)).toThrow(/UNIQUE.*board_pulls/);
    expect(again.delta("b")).toBeUndefined();
    again.record(room("b"));
    expect(again.week().rows[0].total).toBe(4600);
  } finally {
    again.close();
  }
});
it.each(["mint", "order", "card"] as const)(
  "locks pending %s while allowing missing fields to fill",
  (field) => {
    const s = open(),
      pending = room(),
      changed = room();
    pending.pulls[1] = { ...pending.pulls[1], card: "", order: "", mint: null };
    changed.pulls[0][field] = field === "mint" ? wif : room("b").pulls[0][field];
    try {
      s.record(pending);
      s.record({ ...pending, pulls: [] });
      expect(() => s.record(changed)).toThrow();
      s.record(room());
      expect(s.week().rows).toHaveLength(2);
    } finally {
      s.close();
    }
  },
);
it("rejects malformed evidence before writing and accepts the cents ceiling", () => {
  const s = open();
  const g = room(),
    [a, b] = g.pulls;
  const sparse: typeof g.pulls = [];
  sparse[1] = b;
  const bad = [
    { pulls: null },
    { pulls: sparse },
    { pulls: [null, b] },
    { id: 4 },
    { invalidated: 1 },
    { unwound: "false" },
    { handoverMs: 1.2 },
    ...[
      { index: 1 },
      { index: 0.5 },
      { index: -1 },
      { index: 2 },
      { state: "sent" },
      { order: 1 },
      { card: null },
      { mint: 2 },
      { symbol: 4 },
      { checkedCents: -1 },
      { insuredCents: 0.1 },
      { insuredCents: NaN },
      { checkedCents: 100000001 },
      { insuredCents: 100000001 },
    ].map((p) => ({ pulls: [{ ...a, ...p }, b] })),
  ];
  try {
    for (const patch of bad) expect(() => s.record({ ...g, ...patch } as typeof g)).toThrow();
    expect(s.delta("a")).toBeUndefined();
    a.insuredCents = a.checkedCents = 100000000;
    s.record(g);
    expect(s.week().rows[0].total).toBe(100000000);
  } finally {
    s.close();
  }
});
it("skips a malformed stored row without losing its neighbors", () => {
  const s = open();
  s.record(room());
  s.record(room("b"));
  s.close();
  const db = new DatabaseSync(file);
  db.prepare("UPDATE board_games SET evidence=? WHERE game_id='b'").run(
    JSON.stringify({ ...room("b"), pulls: [null, null] }),
  );
  db.close();
  const again = open();
  try {
    expect(again.week()).toMatchObject({ pending: 0, rows: [{ total: 4600 }, { total: 1800 }] });
    expect(again.delta("b")).toBeUndefined();
  } finally {
    again.close();
  }
});

it("counts one Split once for its page's mint, across replays and a restart", () => {
  const s = open();
  s.record(split());
  s.record(split());
  s.close();
  const again = open();
  try {
    again.record(split());
    again.record(room());
    expect(again.week().rows.map((r) => [r.symbol, r.total, r.games])).toEqual([
      ["BONK", 5300, 2],
      ["WIF", 4600, 1],
    ]);
    expect(again.delta("a", "split")?.rows).toMatchObject([{ mint: bonk, added: 3500, total: 5300 }]);
    expect(again.delta("a")?.rows).toHaveLength(2);
  } finally {
    again.close();
  }
});
/** A later Pack, with its own order, that held the Card `split()` won. */
function pulledAgain(id: string) {
  const again = split(id);
  again.pulls[0].card = split().pulls[0].card;
  return again;
}
it("counts a Card again when a later Pack holds it, and no order twice", () => {
  const s = open();
  s.record(split());
  s.record(pulledAgain("b"));
  const other = room("c");
  other.pulls[0].card = split().pulls[0].card;
  s.record(other);
  expect(() => s.record({ ...split("d"), pulls: split().pulls })).toThrow(/UNIQUE.*board_pulls/);
  s.close();
  const again = open();
  try {
    expect(again.week().rows.map((r) => [r.symbol, r.total, r.games])).toEqual([
      ["BONK", 8800, 3],
      ["WIF", 4600, 1],
    ]);
    expect(again.delta("b", "split")?.rows).toMatchObject([{ added: 3500 }]);
  } finally {
    again.close();
  }
});
it("opens a file that counted each Card once, keeps its games and its orders, and then counts a Card again", () => {
  const old = new DatabaseSync(file);
  old.exec(readFileSync(join(import.meta.dirname, "fixtures/board-schema-1.sql"), "utf8"));
  const pull = split().pulls[0];
  old.prepare("INSERT INTO board_games(evidence) VALUES (?)").run(JSON.stringify(split()));
  old.prepare("INSERT INTO board_pulls VALUES ('devnet','split','a',0,?,?)").run(pull.order, pull.card);
  old.close();
  for (const [total, games] of [
    [3500, 1],
    [7000, 2],
  ]) {
    const s = open();
    try {
      expect(s.week().rows).toMatchObject([{ total, games }]);
      expect(() => s.record({ ...split("c"), pulls: split().pulls })).toThrow(/UNIQUE.*board_pulls/);
      s.record(pulledAgain("b"));
      expect(s.week().rows).toMatchObject([{ total: 7000, games: 2 }]);
    } finally {
      s.close();
    }
  }
});
