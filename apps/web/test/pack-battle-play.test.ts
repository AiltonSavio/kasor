import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "@solana/kit";
import { afterEach, expect, it } from "vitest";
import { finishOf } from "@/lib/games/board";
import type { Terms } from "@/lib/games/rooms";
import { openBoard } from "@/server/board";
import { createPlay, type PlayDeps } from "@/server/rooms/play";
import { openFundedRooms } from "@/server/rooms/records";
import { battleOffer, elsewhere, fakeRoom, offer, second } from "./funded-room-fake";

const id = "11".repeat(32); // the fake chain's room id
const pack = { code: "eionepiece_25", name: "Calm Sea", price: "25000000" };
const terms: Terms = {
  network: "devnet",
  version: 1,
  mode: "battle",
  packs: [pack, pack],
  entry: "25000000",
  hash: "a".repeat(64),
};
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close();
});
async function world() {
  const dir = mkdtempSync(join(tmpdir(), "battle-"));
  closing.push(() => rmSync(dir, { recursive: true, force: true }));
  const w = await fakeRoom(battleOffer);
  const now = () => Number(w.state.clock) * 1000;
  const records = openFundedRooms({ file: join(dir, "funded.sqlite"), network: "devnet", now });
  closing.push(records.close);
  const board = openBoard({ file: join(dir, "board.sqlite"), network: "devnet", now });
  closing.push(board.close);
  const game = await records.begin(id, { terms, seats: [offer.first, second] });
  const alerts: string[] = [];
  /** Each delivered Card's Slot and the Seat it went to. */
  const handed: [number, number, Address][] = [];
  /** The same for a Card its Player no longer holds. */
  const away: typeof handed = [];
  const asked: string[] = [];
  let movedAt: number | undefined;
  const deps: PlayDeps = {
    now,
    records,
    machine: async () => ({
      chain: w.deps.chain,
      vault: {
        ...w.deps.vault,
        cardQuote(ask) {
          asked.push(ask.memo);
          return w.deps.vault.cardQuote(ask);
        },
      },
    }),
    signedValue: async () => {
      throw new Error("A Battle's values come from the chain");
    },
    landed: async () => now(),
    moved: async () => {
      movedAt ??= now();
      return movedAt;
    },
    outcome: async () => "unknown",
    send: async () => {},
    record: (g) => board.record(g),
    recorded: async () => false,
    handedOver: async ({ slot, seat, card, holds }) => {
      (holds ? handed : away).push([slot, seat, card]);
    },
    release: () => {},
    vacate: () => {},
    guest: () => undefined,
    alert: (event) => alerts.push(event),
  };
  const make = () => createPlay(deps, { open: true, battles: true });
  let play = make();
  await play.runner(game).then((r) => r.reserve(battleOffer));
  for (const i of [0, 1] as const)
    await w.deps.store.save(game.room, i, await records.store.read(game.room, i));
  records.issue(game.room, 0, "open", "issued", 10);
  records.sign(game.room, 0, "open", { signature: "entry-0", wire: "wire-0" });
  await w.deps.chain.openRoom(battleOffer);
  records.issue(game.room, 1, "join", "issued", 10);
  records.sign(game.room, 1, "join", { signature: "entry-1", wire: "wire-1" });
  await w.deps.chain.joinRoom(game.room, second);
  return {
    w,
    records,
    board,
    alerts,
    handed,
    asked,
    game,
    ticks: async (n: number) => {
      for (let i = 0; i < n; i++) await play.tick();
    },
    restart: () => {
      play = make();
    },
    pastSales: () => play.pastSales(),
    view: async () => {
      const seen = await play.view(id);
      if (!seen) throw new Error("No play");
      return seen;
    },
    evidence: () => {
      const game = board.evidence(id, "battle");
      if (!game) throw new Error("No evidence");
      return game;
    },
  };
}

it("tells nobody a Card, a value or a winner until both values are on chain, then both Players the same", async () => {
  const w = await world();
  w.w.pulls[1].signed = false;
  await w.ticks(4);
  expect(w.w.current().values).toEqual([31000000n, 0n]);
  const before = await w.view();
  expect(before.stage).toBe("opening");
  expect(before.battle).toBeUndefined();
  expect(JSON.stringify(before)).not.toMatch(/card|cents|3100|2200/i);
  w.w.pulls[1].signed = true;
  w.w.state.clock += 15n;
  w.w.refused.add("deliver0").add("deliver1");
  await w.ticks(1);
  expect(await w.view()).toMatchObject({
    stage: "opening",
    battle: { winner: 0, values: ["31000000", "22000000"] },
    packs: [
      { seat: 0, state: "opened", card: { name: "Card 0", cents: 3100 } },
      { seat: 1, state: "opened", card: { name: "Card 1", cents: 2200 } },
    ],
  });
  w.w.refused.clear();
  w.restart();
  await w.ticks(2);
  const after = await w.view();
  expect(after).toMatchObject({
    stage: "finished",
    battle: { winner: 0 },
    packs: [{ state: "delivered" }, { state: "delivered" }],
  });
  expect(after.proof).toBeUndefined();
  w.restart();
  expect(await w.view()).toEqual(after);
});
it("scores each pull once for the Seat that opened it, whoever won the Cards", async () => {
  const w = await world();
  await w.ticks(6);
  expect(w.evidence()).toMatchObject({
    kind: "battle",
    unwound: false,
    pulls: [
      {
        index: 0,
        seat: 0,
        mint: offer.first.mint,
        state: "verified",
        insuredCents: 3100,
        checkedCents: 3100,
      },
      { index: 1, seat: 1, mint: second.mint, state: "verified", insuredCents: 2200, checkedCents: 2200 },
    ],
  });
  expect(w.board.delta(id, "battle")).toMatchObject({
    state: "scored",
    rows: [
      { mint: offer.first.mint, added: 3100, games: 1 },
      { mint: second.mint, added: 2200, games: 1 },
    ],
  });
  expect(finishOf(w.evidence())?.state).toBe("delivered");
  expect(w.records.unsettled()).toEqual([]);
});
it("ends with no winner and no score when a value never comes, and both Players may play again", async () => {
  const w = await world();
  w.w.pulls[1].signed = false;
  await w.ticks(4);
  w.w.state.clock = w.w.current().slots[0].limit - 3600n + 30n;
  await w.ticks(1);
  expect((await w.view()).battle).toBeUndefined();
  w.w.state.clock += 31n;
  await w.ticks(3);
  expect(await w.view()).toMatchObject({
    stage: "finished",
    battle: { winner: "none", values: ["31000000", null] },
    packs: [{ state: "delivered" }, { state: "delivered" }],
  });
  expect(w.board.delta(id, "battle")).toMatchObject({ state: "zero", reason: "undecided", rows: [] });
  expect(finishOf(w.evidence())?.state).toBe("recovered");
  expect(w.records.bound(id)).toBe(false);
  // Each Player keeps the Card from their own Pack, and sells it for their own token.
  expect(w.handed.map(([slot, seat]) => [slot, seat]).sort()).toEqual([
    [0, 0],
    [1, 1],
  ]);
  expect(w.records.unsettled()).toEqual([]);
});
it("pays the winner a Pack's price for a Card that is elsewhere, names that Card, and scores both pulls", async () => {
  const w = await world();
  Object.assign(w.w.pulls[1], { price: 200000000n, to: "elsewhere" });
  await w.ticks(5);
  expect(await w.view()).toMatchObject({ battle: { winner: 1, values: ["31000000", "200000000"] } });
  w.w.state.clock = w.w.current().slots[0].limit + 1n;
  await w.ticks(4);
  expect(await w.view()).toMatchObject({
    stage: "finished",
    packs: [{ state: "delivered" }, { state: "compensated", seat: 1, card: { cents: 20000 } }],
  });
  expect(w.w.cash.players).toEqual([75000000n, 100000000n]);
  expect([...w.w.locations.values()].map((c) => c.owner)).toEqual([second.player, elsewhere]);
  expect(w.evidence().pulls[1]).toMatchObject({
    seat: 1,
    state: "compensated",
    card: w.w.current().slots[1].card,
    insuredCents: 20000,
    checkedCents: 20000,
  });
  expect(w.board.delta(id, "battle")).toMatchObject({
    state: "scored",
    rows: [
      { mint: second.mint, added: 20000 },
      { mint: offer.first.mint, added: 3100 },
    ],
  });
  expect(finishOf(w.evidence())?.state).toBe("recovered");
});
it("gives both Entries back when a Pack is not paid for, and names no winner", async () => {
  const w = await world();
  w.w.refused.add("pay1");
  await w.ticks(1);
  w.w.state.clock = w.w.current().orderCutoff + 1n;
  await w.ticks(4);
  const view = await w.view();
  expect(view.stage).toBe("refunded");
  expect(view.battle).toBeUndefined();
  expect(w.w.cash.players).toEqual([100000000n, 100000000n]);
  expect(w.evidence()).toMatchObject({ unwound: true });
});
it("remembers, through a restart, that the Vault named a Pack another way", async () => {
  const w = await world();
  expect(w.records.memoMismatch()).toBe(false);
  w.w.state.memoFormat = "new";
  await w.ticks(4);
  expect(w.records.memoMismatch()).toBe(true);
  expect(w.alerts).toContain("room");
});
it("calls no Battle off from an old reading: the last value may have landed since", async () => {
  const w = await world();
  w.w.pulls[1].signed = false;
  await w.ticks(4);
  const { read } = w.w.deps.chain;
  w.w.deps.chain.read = async () => {
    throw new Error("RPC down");
  };
  w.w.current().values = [31000000n, 200000000n];
  w.w.state.clock = w.w.current().slots[0].limit;
  await w.ticks(1);
  const old = await w.view();
  expect(old.battle).toBeUndefined();
  expect(old.packs.some((pack) => pack.card)).toBe(false);
  w.w.deps.chain.read = read;
  await w.ticks(1);
  expect((await w.view()).battle?.winner).toBe(1);
});
it("keeps the transaction of one value out of its answer until both are in", async () => {
  const w = await world();
  w.w.pulls[1].signed = false;
  await w.ticks(4);
  for (const what of ["pay0", "value0"])
    w.records.sending(w.game.room, { signature: `sig-${what}`, what, lastValid: 1 });
  await w.ticks(1);
  const signatures = async () => (await w.view()).receipts.map((r) => r.signature);
  expect(await signatures()).toEqual(["entry-0", "entry-1", "sig-pay0"]);
  w.w.pulls[1].signed = true;
  w.w.state.clock += 15n;
  await w.ticks(1);
  expect(await signatures()).toContain("sig-value0");
});
it("asks the Vault again for a missing price every 15 seconds, not on every step", async () => {
  const w = await world();
  w.w.pulls[1].signed = false;
  await w.ticks(8);
  const times = () => w.asked.filter((memo) => memo === "cc-1").length;
  expect(times()).toBe(1);
  w.w.state.clock += 15n;
  await w.ticks(3);
  expect(times()).toBe(2);
});
it("scores nothing when a value is missing, though the Pack's price was paid and the other value is in", async () => {
  const w = await world();
  Object.assign(w.w.pulls[1], { to: "elsewhere", signed: false });
  await w.ticks(4);
  w.w.state.clock = w.w.current().slots[0].limit - 3600n + 61n;
  await w.ticks(2);
  w.w.state.clock = w.w.current().slots[0].limit + 1n;
  await w.ticks(4);
  const { packs } = await w.view();
  expect(packs[1]).toMatchObject({ state: "compensated" });
  expect(packs[1].card).toBeUndefined();
  expect(w.evidence().pulls[1]).toMatchObject({ card: "", insuredCents: null });
  expect(w.board.delta(id, "battle")).toMatchObject({ state: "zero", rows: [] });
  expect(finishOf(w.evidence())?.state).toBe("recovered");
});

it("opens both Cards' checkouts for the winner", async () => {
  const w = await world();
  await w.ticks(8);
  const { battle } = await w.view();
  expect(battle?.winner).toBe(0);
  expect(w.handed.map(([slot, seat]) => [slot, seat]).sort()).toEqual([
    [0, 0],
    [1, 0],
  ]);
});

it("names a Card whose Pack a Player opened without this server, before its checkout opens", async () => {
  const w = await world();
  await w.ticks(8);
  const cards = async () =>
    Promise.all(
      ([0, 1] as const).map(async (i) => (await w.records.store.read(w.game.room, i)).receipt?.name),
    );
  // As the record stands when the whole Battle was finished from a Player's browser.
  await w.records.store.exclusive(w.game.room, async () => {
    for (const i of [0, 1] as const) {
      const record = await w.records.store.read(w.game.room, i);
      await w.records.store.save(w.game.room, i, { ...record, receipt: undefined });
    }
  });
  expect(await cards()).toEqual([undefined, undefined]);
  w.handed.length = 0;
  w.restart();
  expect(await w.pastSales()).toBe(true);
  expect(w.handed).toHaveLength(2);
  expect(await cards()).toEqual(["Card 0", "Card 1"]);
});

it.each([
  // [buyback share, both insured values, both signed prices, who has each Card, by Slot]
  ["100%", 10_000, [2351, 2350], ["23510000", "23500000"], 0, [0, 0]],
  ["90%", 9_000, [3100, 2200], ["27900000", "19800000"], 0, [0, 0]],
  ["85%", 8_500, [2200, 3100], ["18700000", "26350000"], 1, [1, 1]],
  ["85%, a cent apart", 8_500, [2351, 2352], ["19980000", "19990000"], 1, [1, 1]],
  ["85%, a cent apart and signed the same", 8_500, [2350, 2351], ["19980000", "19980000"], "tie", [0, 1]],
] as const)("decides a Battle at %s by the signed prices and scores the insured values", async (...row) => {
  const [, share, cents, prices, winner, owners] = row;
  const w = await world();
  w.records.keepShares(id, [share, share]);
  for (const i of [0, 1] as const) Object.assign(w.w.pulls[i], { cents: cents[i], price: BigInt(prices[i]) });
  await w.ticks(8);
  expect(await w.view()).toMatchObject({ stage: "finished", battle: { winner, values: prices } });
  const seats = [offer.first.player, second.player];
  expect([...w.w.locations.values()].map((c) => c.owner)).toEqual(owners.map((seat) => seats[seat]));
  expect(w.evidence().pulls.map((p) => p.insuredCents)).toEqual(cents);
  expect(w.board.delta(id, "battle")).toMatchObject({ state: "scored" });
  expect(w.records.unsettled()).toEqual([]);
});

it("keeps the signed winner when the rate changed between the two Packs, and scores no value it cannot prove", async () => {
  const w = await world();
  w.records.keepShares(id, [9_000, 9_000]);
  // Ben's Card is insured for more, but was signed at 80%: the program knows only the prices.
  Object.assign(w.w.pulls[0], { cents: 3000, price: 27_000_000n });
  Object.assign(w.w.pulls[1], { cents: 3100, price: 24_800_000n });
  await w.ticks(8);
  expect(await w.view()).toMatchObject({ stage: "finished", battle: { winner: 0 } });
  expect(w.evidence().pulls.map((p) => p.insuredCents)).toEqual([3000, null]);
  expect(w.board.delta(id, "battle")).toMatchObject({ state: "pending", reason: "value" });
  expect(w.records.bound(id)).toBe(false);
  w.w.state.clock += 3_601n;
  await w.ticks(2);
  expect(w.alerts).toContain("room-value-unverified");
  expect(w.records.unsettled()).toEqual([]);
});

it("waits for the insured value of a decided Battle whose other Card was paid back, and lets both Players go", async () => {
  const w = await world();
  w.records.keepShares(id, [8_500, 8_500]);
  Object.assign(w.w.pulls[0], { cents: 3000, price: 27_000_000n });
  Object.assign(w.w.pulls[1], { cents: 2200, price: 18_700_000n, to: "elsewhere" });
  await w.ticks(5);
  w.w.state.clock = w.w.current().slots[0].limit + 1n;
  await w.ticks(4);
  expect(w.evidence().pulls).toMatchObject([
    { state: "verified", insuredCents: null },
    { state: "compensated", insuredCents: 2200 },
  ]);
  expect(w.board.delta(id, "battle")).toMatchObject({ state: "pending", reason: "value" });
  expect(finishOf(w.evidence())?.state).toBe("recovered");
});
