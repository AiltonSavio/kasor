import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "@solana/kit";
import { afterEach, expect, it } from "vitest";
import { finishOf, type GameEvidence } from "@/lib/games/board";
import type { Terms } from "@/lib/games/rooms";
import { openBoard } from "@/server/board";
import { createPlay, type PlayDeps } from "@/server/rooms/play";
import { openFundedRooms } from "@/server/rooms/records";
import type { Receipt } from "@/server/rooms/runner";
import { fakeRoom, offer, second } from "./funded-room-fake";

const id = "11".repeat(32); // the fake chain's room id
const terms: Terms = {
  network: "devnet",
  version: 1,
  mode: "room",
  packs: [
    { code: "eionepiece_25", name: "Calm Sea", price: "25000000" },
    { code: "eionepiece_50", name: "Trade Wind", price: "50000000" },
  ],
  entry: "37500000",
  hash: "a".repeat(64),
};
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close();
});
async function world() {
  const dir = mkdtempSync(join(tmpdir(), "play-"));
  closing.push(() => rmSync(dir, { recursive: true, force: true }));
  const w = await fakeRoom();
  const now = () => Number(w.state.clock) * 1000;
  const records = openFundedRooms({ file: join(dir, "funded.sqlite"), network: "devnet", now });
  closing.push(records.close);
  const board = openBoard({ file: join(dir, "board.sqlite"), network: "devnet", now });
  closing.push(board.close);
  const game = await records.begin(id, { terms, seats: [offer.first, second] });
  const released: string[] = [];
  const alerts: string[] = [];
  const resent: string[] = [];
  const signed = [undefined, undefined] as (number | undefined)[];
  const vaultState = { waiting: 0, cents: [2500, 6000] as (number | undefined)[], asked: [0, 0] };
  const { chain, vault } = w.deps;
  let sent = 0;
  const deps: PlayDeps = {
    now,
    records,
    async machine(_, attempt) {
      const labelled = (name: string, run: () => Promise<string>) => {
        attempt({ signature: `${name}-${++sent}`, what: name });
        return run();
      };
      return {
        vault: {
          ...vault,
          async openPack(memo) {
            const i = Number(memo.slice(3));
            vaultState.asked[i]++;
            if (vaultState.waiting-- > 0)
              throw Object.assign(new Error("wait"), { name: "PackPaymentNotSeen" });
            await vault.openPack(memo);
            const cents = vaultState.cents[i];
            const receipt: Receipt = {
              card: w.arrive(i as 0 | 1),
              signature: `open${i}`,
              name: `Card ${i}`,
              ...(cents === undefined ? {} : { cents }),
            };
            return receipt;
          },
        },
        chain: {
          ...chain,
          paySlot: (r, i, o) => labelled(`pay${i}`, () => chain.paySlot(r, i, o)),
          requestRoomAssignment: (r) => labelled("assignment", () => chain.requestRoomAssignment(r)),
          deliver: (r, i, c) => labelled(`deliver${i}`, () => chain.deliver(r, i, c)),
          compensate: (r, i) => labelled(`compensate${i}`, () => chain.compensate(r, i)),
          payOwed: (r, i) => labelled(`owed${i}`, () => chain.payOwed(r, i)),
          unwindRoom: (r, a) => labelled("unwind", () => chain.unwindRoom(r, a)),
          expireRoom: (r) => labelled("expire", () => chain.expireRoom(r)),
        },
      };
    },
    signedValue: async ({ cents }) => (signed[cents === 2500 ? 0 : 1] === 0 ? undefined : cents),
    landed: async () => now(),
    moved: async () => now(),
    outcome: async () => "unknown",
    send: async (wire) => {
      resent.push(wire);
    },
    record: (g) => board.record(g),
    release: (room) => released.push(room),
    alert: (event) => alerts.push(event),
  };
  const make = () => createPlay(deps, { open: true });
  let play = make();
  /** Both Players' Entries, as the browser's part does them. */
  async function enter(join = true) {
    await play.runner(game).then((r) => r.reserve(offer));
    for (const i of [0, 1] as const)
      await w.deps.store.save(game.room, i, await records.store.read(game.room, i));
    records.issue(game.room, 0, "open", "issued", 10);
    records.sign(game.room, 0, "open", { signature: "entry-0", wire: "wire-0" });
    await chain.openRoom(offer);
    if (!join) return;
    records.issue(game.room, 1, "join", "issued", 10);
    records.sign(game.room, 1, "join", { signature: "entry-1", wire: "wire-1" });
    await chain.joinRoom(game.room, second);
  }
  const ticks = async (n: number) => {
    for (let i = 0; i < n; i++) await play.tick();
  };
  return {
    w,
    records,
    board,
    game,
    released,
    alerts,
    resent,
    signed,
    vaultState,
    deps,
    enter,
    ticks,
    restart: () => {
      play = make();
    },
    view: () => play.view(id),
    evidence: () => board.evidence(id, "mystery") as GameEvidence,
  };
}
const holders = (w: Awaited<ReturnType<typeof world>>) =>
  [...w.w.locations.entries()].map(([card, { owner }]) => [card, owner] as [Address, Address]);

it("plays a paid room to one Card in each Player's wallet, through a restart, and scores it once", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(1);
  expect(await w.view()).toMatchObject({
    stage: "paying",
    entries: ["paid", "paid"],
    packs: [{ state: "paid" }, { state: "paid" }],
  });
  await w.ticks(1);
  expect(await w.view()).toMatchObject({ stage: "assigning" });
  w.restart();
  w.w.assign(1);
  await w.ticks(1);
  expect(await w.view()).toMatchObject({
    stage: "opening",
    packs: [
      { seat: 1, state: "opened", card: { name: "Card 0", cents: 2500 } },
      { seat: 0, state: "opened", card: { name: "Card 1", cents: 6000 } },
    ],
  });
  w.restart();
  await w.ticks(3);
  expect(await w.view()).toMatchObject({
    stage: "finished",
    packs: [{ state: "delivered" }, { state: "delivered" }],
  });
  expect(holders(w).map(([, owner]) => owner)).toEqual([second.player, offer.first.player]);
  expect(w.w.effects.filter((e) => /^(generate|pay|openPack|deliver)/.test(e)).sort()).toEqual(
    ["generate0", "generate1", "pay0", "pay1", "openPack0", "openPack1", "deliver0", "deliver1"].sort(),
  );
  expect(w.evidence()).toMatchObject({
    id,
    unwound: false,
    pulls: [
      {
        index: 0,
        seat: 1,
        mint: second.mint,
        order: "cc-0",
        state: "verified",
        insuredCents: 2500,
        checkedCents: 2500,
      },
      { index: 1, seat: 0, mint: offer.first.mint, order: "cc-1", state: "verified", insuredCents: 6000 },
    ],
  });
  expect(w.board.delta(id)?.state).toBe("scored");
  expect(w.records.unsettled()).toEqual([]);
});
it("keeps a receipt of every transaction, saved before it was sent", async () => {
  const w = await world();
  await w.enter();
  w.w.refused.add("pay0");
  await w.ticks(1);
  expect(w.records.receipts(w.game.room).map((r) => r.what)).toEqual(
    expect.arrayContaining(["pay0", "pay1"]),
  );
});
it("waits for a slow payment callback without asking for another Pack", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(0);
  w.vaultState.waiting = 4;
  await w.ticks(2);
  expect(await w.view()).toMatchObject({ stage: "opening", packs: [{ state: "paid" }, { state: "paid" }] });
  await w.ticks(4);
  expect(w.w.effects.filter((e) => e.startsWith("generate"))).toHaveLength(2);
  expect(await w.view()).toMatchObject({ stage: "finished" });
});
it("pays a Player back when their Pack never delivers a Card, and scores neither", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(0);
  const { machine } = w.deps;
  w.deps.machine = async (g, a) => {
    const m = await machine(g, a);
    return {
      ...m,
      vault: {
        ...m.vault,
        openPack: (memo) => {
          if (memo === "cc-1") throw new Error("PACK_NOT_COVERED");
          return m.vault.openPack(memo);
        },
      },
    };
  };
  w.restart();
  await w.ticks(3);
  expect(await w.view()).toMatchObject({
    stage: "opening",
    packs: [{ state: "delivered" }, { state: "paid" }],
  });
  expect((await w.view())?.packs[1].limit).toBeGreaterThan(Number(w.w.state.clock) * 1000);
  w.w.state.clock += 9000n;
  await w.ticks(4);
  expect(await w.view()).toMatchObject({
    stage: "finished",
    packs: [{ state: "delivered" }, { state: "compensated" }],
  });
  expect(w.w.cash.players).toEqual([62500000n, 112500000n]);
  expect(finishOf(w.evidence())?.state).toBe("recovered");
  expect(w.board.delta(id)).toMatchObject({ state: "zero", reason: "compensated" });
});
it("delivers a Card whose value the Vault does not sign, and scores the game when it signs later", async () => {
  const w = await world();
  await w.enter();
  const holders: string[] = [];
  const { signedValue } = w.deps;
  w.deps.signedValue = async (input) => {
    holders.push(input.holder);
    return signedValue(input);
  };
  w.restart();
  w.signed[1] = 0;
  await w.ticks(2);
  w.w.assign(1);
  await w.ticks(5);
  expect(await w.view()).toMatchObject({ stage: "finished" });
  expect(w.evidence().pulls.map((p) => p.checkedCents)).toEqual([2500, null]);
  expect(w.board.delta(id)).toMatchObject({ state: "pending", reason: "value" });
  // The Vault signs a value only for whoever holds the Card, so it is asked about the Players, never the room.
  expect(new Set(holders)).toEqual(new Set([offer.first.player, second.player]));
  // Both may start another room while the value is waited for.
  expect(w.records.bound(id)).toBe(false);
  const asked = holders.length;
  await w.ticks(3);
  expect(holders).toHaveLength(asked);
  w.signed[1] = undefined;
  w.w.state.clock += 20n;
  w.restart();
  await w.ticks(1);
  expect(w.evidence().pulls.map((p) => p.checkedCents)).toEqual([2500, 6000]);
  expect(w.board.delta(id)?.state).toBe("scored");
  expect(w.records.unsettled()).toEqual([]);
});
it("stops asking for a value after an hour and says so once", async () => {
  const w = await world();
  await w.enter();
  w.signed[1] = 0;
  await w.ticks(2);
  w.w.assign(0);
  await w.ticks(5);
  expect(w.records.unsettled()).toHaveLength(1);
  expect(w.alerts).not.toContain("room-value-unverified");
  w.deps.landed = async () => Number(w.w.state.clock) * 1000 - 3_600_001;
  w.w.state.clock += 3601n;
  await w.ticks(3);
  expect(w.records.unsettled()).toEqual([]);
  expect(w.alerts.filter((a) => a === "room-value-unverified")).toHaveLength(1);
});
it("checks each Card against the buyback share its Pack was reserved at", async () => {
  const w = await world();
  w.records.keepShares(id, [8500, 9000]);
  await w.enter();
  const shares: (number | undefined)[] = [];
  const { signedValue } = w.deps;
  w.deps.signedValue = async (input) => {
    shares.push(input.buybackBps);
    return signedValue(input);
  };
  w.restart();
  await w.ticks(2);
  w.w.assign(0);
  await w.ticks(4);
  expect(shares.sort()).toEqual([8500, 9000]);
});
it("gives the first Player their Entry back and frees both Seats when nobody joins", async () => {
  const w = await world();
  await w.enter(false);
  await w.ticks(1);
  expect(await w.view()).toMatchObject({ stage: "joining", entries: ["paid", "due"] });
  w.w.state.clock += 1801n;
  await w.ticks(2);
  expect(await w.view()).toMatchObject({ stage: "refunded" });
  expect(w.released).toEqual([id]);
  expect(w.w.cash.players[0]).toBe(100000000n);
  expect(w.records.unsettled()).toEqual([]);
  expect(w.evidence()).toBeUndefined();
});
it("returns both Entries when the Assignment never comes", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.state.clock += 301n;
  await w.ticks(1);
  expect(await w.view()).toMatchObject({ stage: "refunding" });
  await w.ticks(4);
  expect(await w.view()).toMatchObject({ stage: "refunded" });
  expect(w.w.cash.players).toEqual([100000000n, 100000000n]);
  expect(w.evidence()).toMatchObject({ unwound: true });
});
it("sends a signed Entry again until it lands, and drops one that never can", async () => {
  const w = await world();
  w.records.issue(w.game.room, 0, "open", "issued", 10);
  w.records.sign(w.game.room, 0, "open", { signature: "entry-0", wire: "wire-0" });
  await w.ticks(1);
  expect(w.resent).toEqual(["wire-0"]);
  expect(await w.view()).toMatchObject({ stage: "entry", entries: ["sent", "due"] });
  w.deps.outcome = async () => "dead";
  await w.ticks(1);
  expect(w.records.started(id)).toBe(false);
  expect(await w.view()).toMatchObject({ stage: "entry", entries: ["due", "due"] });
});
it("sends nothing after another server took the room over", async () => {
  const w = await world();
  await w.enter();
  const { machine } = w.deps;
  const before = w.w.effects.length;
  w.deps.machine = async (g, attempt) => {
    const m = await machine(g, attempt);
    return {
      ...m,
      chain: {
        ...m.chain,
        read: async (r) => {
          const snapshot = await m.chain.read(r);
          w.w.state.clock += 120n; // the lease ran out while this server stood still
          return snapshot;
        },
      },
    };
  };
  w.restart();
  await w.ticks(1);
  expect(w.w.effects).toHaveLength(before);
});
