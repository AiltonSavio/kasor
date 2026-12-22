import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSlotAddress } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { afterEach, expect, it } from "vitest";
import { finishOf, type GameEvidence } from "@/lib/games/board";
import type { Terms } from "@/lib/games/rooms";
import { openBoard } from "@/server/board";
import { createPlay, type PlayDeps } from "@/server/rooms/play";
import { openFundedRooms } from "@/server/rooms/records";
import type { Receipt } from "@/server/rooms/runner";
import { elsewhere, fakeRoom, offer, second } from "./funded-room-fake";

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
  /** Second Players the matching has seated. */
  const guests = new Set<string>();
  const alerts: string[] = [];
  /** Each delivered Card's Slot and the Seat it went to. */
  const handed: [number, number, Address][] = [];
  /** The same for a Card its Player no longer holds. */
  const away: typeof handed = [];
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
        attempt({ signature: `${name}-${++sent}`, what: name, lastValidBlockHeight: 10 });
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
          sweepSlot: (r, i) => labelled(`sweep${i}`, () => chain.sweepSlot(r, i)),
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
    recorded: async () => false,
    handedOver: async ({ slot, seat, card, holds }) => {
      (holds ? handed : away).push([slot, seat, card]);
    },
    release: (room) => released.push(room),
    vacate: (_, player) => {
      released.push(player);
      guests.delete(player);
    },
    guest: () => [...guests][0],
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
    guests,
    alerts,
    handed,
    away,
    resent,
    signed,
    vaultState,
    deps,
    enter,
    ticks,
    restart: () => {
      play = make();
    },
    pastSales: () => play.pastSales(),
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
const down = async () => {
  throw new Error("history offline");
};
it("expires an unjoined room while the network's history cannot be read", async () => {
  const w = await world();
  await w.enter(false);
  w.deps.outcome = down;
  w.deps.landed = down;
  w.restart();
  w.w.state.clock += 1801n;
  await w.ticks(3);
  expect(w.w.effects).toContain("expireRoom");
  expect(await w.view()).toMatchObject({ stage: "refunded" });
  expect(w.released).toEqual([id]);
});
it("never forgets a paid Entry whose room is on chain, whatever the history says", async () => {
  const w = await world();
  await w.enter(false);
  w.deps.outcome = async () => "dead";
  w.restart();
  await w.ticks(2);
  expect(w.records.unsettled()).toHaveLength(1);
  expect(w.records.bound(id)).toBe(true);
  expect(await w.view()).toMatchObject({ stage: "joining", entries: ["paid", "due"] });
});
it("shows the room's expiry, not a Leave that never landed", async () => {
  const w = await world();
  await w.enter(false);
  w.records.issue(w.game.room, 0, "leave", "issued", 10);
  w.records.sign(w.game.room, 0, "leave", { signature: "leave-0", wire: "wire-leave" });
  await w.ticks(1);
  expect(w.resent).toContain("wire-leave");
  w.w.state.clock += 1801n;
  await w.ticks(3);
  expect((await w.view())?.receipts.map((r) => r.what)).toEqual(["open", "expire"]);
});
it("keeps a sent transaction until the network says it can no longer land", async () => {
  const w = await world();
  await w.enter();
  w.deps.landed = async () => undefined;
  w.restart();
  await w.ticks(1);
  w.w.state.clock += 600n;
  await w.ticks(1);
  expect(w.records.receipts(w.game.room).map((r) => r.what)).toContain("pay0");
  w.deps.outcome = async (signature) => (signature.startsWith("pay0") ? "dead" : "unknown");
  await w.ticks(1);
  expect(w.records.receipts(w.game.room).map((r) => r.what)).not.toContain("pay0");
});
it("gives both Entries back, frees both Players, and still collects a Pack refund that comes hours later", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.state.clock += 100_000n;
  await w.ticks(4);
  expect(await w.view()).toMatchObject({ stage: "refunded" });
  expect(w.records.bound(id)).toBe(false);
  expect(w.records.unsettled()).toHaveLength(1);
  // Someone's stray transfer is swept too, and is not taken for the Pack's refund.
  w.w.snapshot.balances[0] = 1_000_000n;
  w.w.state.clock += 100n;
  await w.ticks(2);
  expect(w.w.effects).toContain("sweep0");
  w.w.effects.length = 0;
  w.w.snapshot.balances[0] = 25_000_000n;
  w.w.state.clock += 3600n;
  await w.ticks(2);
  expect(w.w.effects).toContain("sweep0");
  w.w.snapshot.balances[1] = 50_000_000n;
  w.w.state.clock += 3600n;
  await w.ticks(3);
  expect(w.w.effects).toContain("sweep1");
  expect(w.records.unsettled()).toEqual([]);
});
it("says once when a Pack's refund never comes", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.state.clock += 100_000n;
  await w.ticks(4);
  w.w.state.clock += 4n * 86_400n;
  await w.ticks(3);
  expect(w.alerts.filter((a) => a === "room-pack-refund-missing")).toHaveLength(1);
  expect(w.records.unsettled()).toEqual([]);
});
it("finishes a game whose paid-back Player signed the Card away", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(0);
  await w.ticks(1);
  w.w.refused.add("deliver1");
  await w.ticks(2);
  w.w.state.clock += 9000n;
  await w.ticks(1);
  expect(w.w.current().slots[1].state).toBe("Compensated");
  w.w.current().slots[1].state = "GivenUp";
  await w.ticks(3);
  expect(await w.view()).toMatchObject({
    stage: "finished",
    packs: [{ state: "delivered" }, { state: "returned" }],
  });
  expect(finishOf(w.evidence())?.state).toBe("recovered");
});
it("asks again for an opening receipt that did not come, so the game still scores", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(0);
  await w.ticks(1);
  await w.records.store.exclusive(w.game.room, async () => {
    for (const i of [0, 1] as const) {
      const { receipt: _, ...rest } = await w.records.store.read(w.game.room, i);
      await w.records.store.save(w.game.room, i, rest);
    }
  });
  const { machine } = w.deps;
  let offline = true;
  w.deps.machine = async (g, a) => {
    const m = await machine(g, a);
    const openPack: typeof m.vault.openPack = async (memo) => {
      if (offline) throw new Error("Vault offline");
      const i = Number(memo.slice(3));
      return { card: w.w.current().slots[i].card, signature: `open${i}`, cents: [2500, 6000][i] };
    };
    return { ...m, vault: { ...m.vault, openPack } };
  };
  w.restart();
  await w.ticks(3);
  expect(w.board.delta(id)?.state).toBe("pending");
  offline = false;
  w.w.state.clock += 20n;
  await w.ticks(2);
  expect(w.board.delta(id)?.state).toBe("scored");
});
it("keeps trying to score a finished game while the Leaderboard cannot be written", async () => {
  const w = await world();
  await w.enter();
  w.signed[1] = 0;
  await w.ticks(2);
  w.w.assign(0);
  await w.ticks(4);
  const { record } = w.deps;
  w.deps.record = () => {
    throw new Error("database is locked");
  };
  w.signed[1] = undefined;
  w.w.state.clock += 20n;
  await w.ticks(2);
  expect(w.records.unsettled()).toHaveLength(1);
  w.deps.record = record;
  w.w.state.clock += 20n;
  await w.ticks(2);
  expect(w.board.delta(id)?.state).toBe("scored");
});
it("finishes when a delivery is known to have landed but its time cannot be read", async () => {
  const w = await world();
  await w.enter();
  w.deps.landed = async () => undefined;
  w.deps.outcome = async () => "landed";
  w.restart();
  await w.ticks(2);
  w.w.assign(0);
  await w.ticks(3);
  w.w.state.clock += 90n;
  await w.ticks(2);
  expect(await w.view()).toMatchObject({ stage: "finished" });
});
it("drops a dead Leave when somebody else expired the room", async () => {
  const w = await world();
  await w.enter(false);
  w.records.issue(w.game.room, 0, "leave", "issued", 10);
  w.records.sign(w.game.room, 0, "leave", { signature: "leave-0", wire: "wire-leave" });
  w.w.state.clock += 1801n;
  await w.w.deps.chain.expireRoom(w.game.room);
  w.deps.outcome = async () => "dead";
  await w.ticks(3);
  expect((await w.view())?.receipts.map((r) => r.what)).toEqual(["open"]);
  expect(w.released).toEqual([id]);
});
it("frees the second Seat when its payment never lands, and the room goes on waiting", async () => {
  const w = await world();
  await w.enter(false);
  w.records.issue(w.game.room, 1, "join", "issued", 10);
  w.records.sign(w.game.room, 1, "join", { signature: "entry-1", wire: "wire-1" });
  w.deps.outcome = async (signature) => (signature === "entry-1" ? "dead" : "landed");
  await w.ticks(1);
  expect(w.released).toEqual([second.player]);
  expect(w.records.game(id)?.seats).toEqual([offer.first]);
  expect(await w.view()).toMatchObject({ stage: "joining", entries: ["paid", "due"] });
});
it("frees the room when its first payment never lands", async () => {
  const w = await world();
  w.records.issue(w.game.room, 0, "open", "issued", 10);
  w.records.sign(w.game.room, 0, "open", { signature: "entry-0", wire: "wire-0" });
  w.deps.outcome = async () => "dead";
  await w.ticks(1);
  expect(w.released).toEqual([id]);
  expect(w.records.bound(id)).toBe(false);
});
it("frees a second Seat whose payment was never saved, and leaves one that was alone", async () => {
  const w = await world();
  await w.enter(false);
  w.guests.add(second.player);
  await w.ticks(1);
  expect(w.released).toEqual([second.player]);
  expect(w.records.game(id)?.seats).toEqual([offer.first]);
  w.guests.add(second.player);
  w.records.seat(id, second);
  w.records.issue(w.game.room, 1, "join", "issued", 10);
  w.records.sign(w.game.room, 1, "join", { signature: "entry-1", wire: "wire-1" });
  await w.ticks(1);
  expect(w.released).toEqual([second.player]);
  expect(w.records.game(id)?.seats).toHaveLength(2);
});

it("opens a checkout for each delivered Card's Player, once, and again after a restart that missed it", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(1);
  await w.ticks(5);
  const [first, other] = holders(w).map(([card]) => card);
  const both = [
    [0, 1, first],
    [1, 0, other],
  ];
  expect([...w.handed].sort()).toEqual(both);
  w.handed.length = 0;
  w.restart();
  await w.pastSales();
  expect([...w.handed].sort()).toEqual(both);
});
it("says so when a Card's Player had it sent to another wallet", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(1);
  await w.ticks(5);
  w.handed.length = 0;
  const [card] = holders(w)[0];
  const at = w.w.locations.get(card);
  if (at) w.w.locations.set(card, { ...at, owner: elsewhere });
  w.restart();
  await w.pastSales();
  expect(w.handed.map(([slot]) => slot)).toEqual([1]);
  expect(w.away).toEqual([[0, 1, card]]);
});
it("asks again while an old reading still shows a delivered Card in the room", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(1);
  await w.ticks(5);
  w.handed.length = 0;
  const [card] = holders(w)[0];
  const at = w.w.locations.get(card);
  if (!at) throw new Error("No Card");
  w.w.locations.set(card, { ...at, owner: await findSlotAddress(w.game.room, 0) });
  w.restart();
  expect(await w.pastSales()).toBe(false);
  expect(w.handed.map(([slot]) => slot)).toEqual([1]);
  expect(w.away).toEqual([]);
  w.w.locations.set(card, at);
  expect(await w.pastSales()).toBe(true);
  expect(w.handed.map(([slot]) => slot)).toEqual([1, 0]);
});
it("reads no room again at a start when its Cards' checkouts are all on record", async () => {
  const w = await world();
  await w.enter();
  await w.ticks(2);
  w.w.assign(1);
  await w.ticks(5);
  w.deps.recorded = async () => true;
  w.deps.machine = async () => {
    throw new Error("read again");
  };
  w.restart();
  expect(await w.pastSales()).toBe(true);
  expect(w.alerts).toEqual([]);
});
it("keeps a finished room until its Cards' checkouts are open", async () => {
  const w = await world();
  await w.enter();
  const { handedOver } = w.deps;
  w.deps.handedOver = async () => {
    throw new Error("the checkout file is busy");
  };
  w.restart();
  await w.ticks(2);
  w.w.assign(1);
  await w.ticks(5);
  expect(w.records.unsettled()).toHaveLength(1);
  expect(w.records.bound(id)).toBe(false);
  w.deps.handedOver = handedOver;
  w.w.state.clock += 20n;
  await w.ticks(1);
  expect(w.handed).toHaveLength(2);
  expect(w.records.unsettled()).toEqual([]);
});

it("lets a room go after an hour when a Card's checkout cannot be opened, and tries again at the next start", async () => {
  const w = await world();
  await w.enter();
  const { handedOver } = w.deps;
  w.deps.handedOver = async () => {
    throw new Error("the checkout file is busy");
  };
  w.restart();
  await w.ticks(2);
  w.w.assign(1);
  await w.ticks(5);
  w.w.state.clock += 3_700n;
  await w.ticks(2);
  expect(w.records.unsettled()).toEqual([]);
  w.deps.handedOver = handedOver;
  w.restart();
  await w.pastSales();
  expect(w.handed).toHaveLength(2);
});
