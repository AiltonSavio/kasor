import { findRoomAddress, findSlotAddress } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { beforeEach, expect, it, vi } from "vitest";
import { createRoomRunner } from "@/server/rooms/runner";
import { fakeRoom, offer, second } from "./funded-room-fake";

const gate = vi.hoisted(() => ({ open: false }));
vi.mock("@/server/rooms/gate", () => ({
  get FUNDED_ROOMS_OPEN() {
    return gate.open;
  },
}));
type World = Awaited<ReturnType<typeof fakeRoom>>;
const create = (w: World) => createRoomRunner(w.deps).create(offer);
const step = (w: World) => createRoomRunner(w.deps).step(offer.roomId, second);
const count = (w: World, name: string) => w.effects.filter((e) => e === name).length;
async function start(n: number) {
  const w = await fakeRoom();
  await create(w);
  for (let j = 0; j < n; j++) await step(w);
  return w;
}
it("creation is closed before either Pack is requested", async () => {
  const real = await vi.importActual<typeof import("@/server/rooms/gate")>("@/server/rooms/gate");
  expect(real.FUNDED_ROOMS_OPEN).toBe(false);
  gate.open = real.FUNDED_ROOMS_OPEN;
  const w = await fakeRoom();
  await expect(create(w)).rejects.toMatchObject({ name: "FundedRoomsClosed" });
  expect(w.effects).toEqual([]);
});

beforeEach(() => {
  gate.open = true;
});
it.each([0, 1])("a refusal by machine %i leaves both Entries untouched", async (i) => {
  const w = await fakeRoom();
  w.refused.add(`generate${i}`);
  await expect(create(w)).rejects.toMatchObject({ name: "Refused" });
  expect(w.snapshot.room).toBeUndefined();
  expect(w.cash.players).toEqual([100000000n, 100000000n]);
  expect(w.cash.vault).toBe(0n);
});
it("reserves both Packs once and leaves the room to the Player's own signature", async () => {
  const w = await fakeRoom();
  const runner = createRoomRunner(w.deps);
  expect(await runner.reserve(offer)).toBe(100n + 120n);
  w.state.clock += 60n;
  expect(await runner.reserve(offer)).toBe(100n + 120n);
  expect(w.effects).toEqual(["generate0", "generate1"]);
  expect(w.snapshot.room).toBeUndefined();
  w.state.clock = 221n;
  await expect(runner.reserve(offer)).rejects.toMatchObject({ name: "PackAnswerStale" });
  expect(w.effects).toEqual(["generate0", "generate1"]);
});
it("reserves no Pack while rooms are closed", async () => {
  gate.open = false;
  const w = await fakeRoom();
  await expect(createRoomRunner(w.deps).reserve(offer)).rejects.toMatchObject({ name: "FundedRoomsClosed" });
  expect(w.effects).toEqual([]);
});
it("an uncertain generation stays closed without another request", async () => {
  const w = await fakeRoom();
  w.state.crash = "after generate0";
  await expect(create(w)).rejects.toMatchObject({ name: "Crash" });
  w.state.uncertain = true;
  await expect(create(w)).rejects.toMatchObject({ name: "PackRequestUncertain" });
  expect(w.effects).toEqual(["generate0"]);
});
it("serializes competing workers and respects the last second of each window", async () => {
  const w = await fakeRoom();
  await Promise.all([create(w), create(w)]);
  w.state.clock = w.current().joinCutoff;
  await step(w);
  expect(w.snapshot.balances).toEqual([25000000n, 50000000n]);
  expect(w.snapshot.vault).toBe(75000000n);
  expect(w.cash.reserved).toBe(75000000n);
  w.state.clock = w.current().orderCutoff;
  await step(w);
  w.state.clock = w.current().requestCutoff;
  await step(w);
  w.state.clock = w.snapshot.allocation?.terms.cutoff ?? 0n;
  await step(w);
  expect(w.effects).toEqual(["generate0", "generate1", "openRoom", "joinRoom", "pay0", "pay1", "request"]);
  w.assign(1);
  await Promise.all([step(w), step(w)]);
  const card = w.arrive(0);
  w.state.clock = w.current().slots[0].limit;
  await step(w);
  expect(w.locations.get(card)?.owner).toBe(second.player);
  expect(w.current().slots[1].state).toBe("Paid");
  w.state.clock++;
  await step(w);
  await step(w);
  expect(w.cash.players).toEqual([112500000n, 62500000n]);
});
it("rejects a fixture Allocation even when assigned", async () => {
  const w = await start(3);
  w.assign();
  if (w.snapshot.allocation) w.snapshot.allocation.terms.kind = 0;
  await expect(step(w)).rejects.toMatchObject({ name: "WrongAllocation" });
  expect(count(w, "openPack0")).toBe(0);
});
it("a lost opening reply cannot cause another open while its status is unknown", async () => {
  const w = await start(3);
  w.assign();
  w.state.crash = "after openPack0";
  await expect(step(w)).rejects.toMatchObject({ name: "Crash" });
  w.state.uncertain = true;
  w.state.crash = "";
  await expect(step(w)).rejects.toMatchObject({ name: "PackOpenUncertain" });
  w.arrive(1);
  await expect(step(w)).rejects.toMatchObject({ name: "PackOpenUncertain" });
  expect(count(w, "openPack0")).toBe(1);
  expect(count(w, "deliver1")).toBe(1);
});
for (const standard of ["core", "pnft", "legacy", "compressed"] as const) {
  it(`delivers a proven ${standard} Card according to the Assignment`, async () => {
    const w = await start(3);
    w.assign(1);
    const card = w.arrive(0, standard);
    w.arrive(1, standard, undefined, "wrong");
    await step(w);
    expect(w.locations.get(card)).toEqual({ owner: second.player, standard });
    expect(w.alerts).toEqual([expect.stringContaining("1/UnprovenDelivery/")]);
    expect(w.current().slots[1].state).toBe("Paid");
  });
  it(`releases only a proven ${standard} Card after unwind`, async () => {
    const w = await start(2);
    w.state.clock = w.current().requestCutoff + 1n;
    await step(w);
    const card = w.arrive(0, standard);
    w.arrive(1, standard, undefined, "wrong");
    await step(w);
    await step(w);
    expect(w.locations.get(card)).toEqual({ owner: w.parties.treasury, standard });
    expect(count(w, "release0")).toBe(1);
    expect(count(w, "release1")).toBe(0);
  });
  it(`recovers a ${standard} delivery refusal without blocking Slot 1`, async () => {
    const w = await start(3);
    w.assign(1);
    const card = w.arrive(0, standard);
    w.unusable.add(0);
    const room = await findRoomAddress(offer.roomId);
    if (standard === "core" || standard === "compressed") {
      w.arrive(1);
      w.refused.add("deliver0");
      await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
      expect(count(w, "deliver1")).toBe(1);
      expect(count(w, "hold0")).toBe(0);
      expect(w.current().slots[0].state).toBe("Paid");
      w.refused.clear();
      await step(w);
      expect(count(w, "deliver0")).toBe(1);
      expect(w.locations.get(card)).toEqual({ standard, owner: second.player });
      return;
    }
    await expect(w.deps.chain.deliver(room, 0, { card, standard })).rejects.toMatchObject({
      name: "RecipientAccountUnusable",
    });
    await step(w);
    expect(w.current().slots[0]).toMatchObject({
      state: "Held",
      card,
      standard,
    });
    expect(w.cash.reserved).toBe(50000000n);
    const send = (other: Address, kind: "pnft" | "legacy") =>
      w.deps.chain.sendHeld(room, 0, { card: other, standard: kind }, second.player);
    await expect(send(card, standard)).rejects.toMatchObject({ name: "RecipientAccountUnusable" });
    await expect(send(second.player, standard)).rejects.toMatchObject({ name: "NotTheHeldCard" });
    await expect(send(card, standard === "pnft" ? "legacy" : "pnft")).rejects.toMatchObject({
      name: "NotTheHeldCard",
    });
    w.arrive(1);
    w.deps.chain.delivery = vi.fn(w.deps.chain.delivery);
    await step(w);
    expect(w.deps.chain.delivery).toHaveBeenCalledTimes(1);
    expect(w.current().slots.map((s) => s.state)).toEqual(["Held", "Delivered"]);
    expect(w.alerts).toEqual([]);
    w.state.clock += 8101n;
    w.unusable.clear();
    await step(w);
    await step(w);
    expect(w.locations.get(card)).toEqual({ standard, owner: second.player });
    expect(count(w, "send0")).toBe(1);
    expect(w.cash.reserved).toBe(0n);
    await expect(send(card, standard)).rejects.toMatchObject({ name: "SlotNotHeld" });
  });
  for (const action of [
    "deliver",
    "release",
    ...(["pnft", "legacy"].includes(standard) ? ["hold", "send"] : []),
  ]) {
    for (const phase of ["before", "after"]) {
      it(`recovers ${phase} ${action} for ${standard}`, async () => {
        const w = await start(3);
        if (action === "release") {
          w.state.clock += 301n;
          await step(w);
        } else w.assign();
        const card = w.arrive(0, standard);
        w.arrive(1);
        if (action === "hold" || action === "send") w.unusable.add(0);
        if (action === "send") {
          await step(w);
          w.unusable.clear();
        }
        w.state.crash = `${phase} ${action}0`;
        await expect(step(w)).rejects.toMatchObject({ name: "Crash" });
        w.state.crash = "";
        await step(w);
        await step(w);
        if (action === "hold") {
          expect(w.current().slots[0]).toMatchObject({ state: "Held", card, standard });
          expect(w.locations.get(card)?.owner).toBe(
            await findSlotAddress(await findRoomAddress(offer.roomId), 0),
          );
          w.unusable.clear();
          await step(w);
          expect(w.locations.get(card)).toEqual({ standard, owner: offer.first.player });
          expect(count(w, "send0")).toBe(1);
        }
        expect(count(w, `${action}0`)).toBe(1);
        expect(w.cash.reserved).toBe(0n);
      });
    }
  }
}
it("does not hold after the limit passes during delivery", async () => {
  const w = await start(3);
  w.assign();
  w.arrive(0, "legacy");
  w.deps.chain.deliver = async () => {
    w.state.clock += 8101n;
    throw Object.assign(new Error(), { name: "RecipientAccountUnusable" });
  };
  await step(w);
  expect(w.current().slots[0].state).toBe("Paid");
  expect(w.alerts).toEqual([]);
  await step(w);
  expect(count(w, "hold0")).toBe(0);
  expect(w.current().slots[0].state).toBe("Compensated");
  expect(w.current().owed[0]).toBe(offer.packs[0].price);
  const before = w.cash.players[0];
  await step(w);
  expect(w.current().owed[0]).toBe(0n);
  expect(w.cash.players[0]).toBe(before + offer.packs[0].price);
  expect(count(w, "owed0")).toBe(1);
});
it("checks the current owner and the Vault's delivery memo independently", async () => {
  const w = await start(3);
  w.assign();
  await step(w);
  w.arrive(0, "core", second.player);
  w.arrive(1, "core", undefined, "unrelated");
  await step(w);
  expect(w.alerts.map((s) => s.split("/")[1]).sort()).toEqual(["CardNotInSlot", "UnprovenDelivery"]);
  expect(w.effects.slice(-2).sort()).toEqual(["openPack0", "openPack1"]);
});
it("a frozen refund never blocks the other seat", async () => {
  const w = await start(1);
  w.state.clock = w.current().orderCutoff + 1n;
  await step(w);
  w.refused.add("owed0");
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  expect(w.cash.players).toEqual([62500000n, 100000000n]);
  w.refused.clear();
  await step(w);
  expect(count(w, "owed1")).toBe(1);
});

const outcomes = [
  ["both delivered", [62.5, 62.5, 300, 75], ["deliver0", "deliver1"]],
  ["first compensated", [87.5, 62.5, 275, 75], ["compensate0", "deliver1", "owed0"]],
  ["second compensated", [62.5, 112.5, 250, 75], ["deliver0", "compensate1", "owed1"]],
  ["both compensated", [87.5, 112.5, 225, 75], ["compensate0", "compensate1", "owed0", "owed1"]],
  ["unwind neither", [100, 100, 300, 0], []],
  ["unwind first paid", [100, 100, 275, 25], ["pay0"]],
  ["unwind second paid", [100, 100, 250, 50], ["pay1"]],
  ["unwind both paid", [100, 100, 225, 75], ["pay0", "pay1"]],
  ["unwind requested", [100, 100, 225, 75], ["pay0", "pay1", "request"]],
] as const;
for (const [scenario, expected, actions] of outcomes) {
  const unwind = scenario.startsWith("unwind");
  const wanted = [
    "generate0",
    "generate1",
    "openRoom",
    "joinRoom",
    ...(unwind ? ["unwind", "owed0", "owed1"] : ["pay0", "pay1", "request", "openPack0", "openPack1"]),
    ...actions,
  ];
  for (const phase of ["before", "after"]) {
    it.each(wanted)(`${scenario} restarts ${phase} %s`, async (action) => {
      const w = await fakeRoom();
      w.state.crash = `${phase} ${action}`;
      let crashed = false;
      for (const i of [0, 1]) if (!wanted.includes(`pay${i}`)) w.refused.add(`pay${i}`);
      for (let n = 0; n < 18; n++) {
        const state = w.snapshot.room?.state;
        if (
          state === "Locked" &&
          w.current().slots.every((s, i) => s.state === "Paid" || !wanted.includes(`pay${i}`)) &&
          !wanted.includes("request")
        )
          w.state.clock = w.current().requestCutoff + 1n;
        if (state === "Requested") {
          if (unwind) w.state.clock = (w.snapshot.allocation?.terms.cutoff ?? 0n) + 1n;
          else {
            w.assign();
            for (const i of [0, 1] as const)
              if (
                count(w, `openPack${i}`) &&
                wanted.includes(`deliver${i}`) &&
                w.current().slots[i].state === "Paid"
              )
                w.arrive(i);
            if (
              [0, 1].every(
                (i) =>
                  count(w, `openPack${i}`) && (!wanted.includes(`deliver${i}`) || count(w, `deliver${i}`)),
              )
            )
              w.state.clock = w.current().slots[0].limit + 1n;
          }
        }
        try {
          if (!state) await create(w);
          else await step(w);
        } catch (e) {
          if (e instanceof Error && e.name === "Refused" && w.refused.size) {
            if (w.state.crash === "halted") {
              crashed = true;
              w.state.crash = "";
            }
            continue;
          }
          expect(e).toMatchObject({ name: "Crash" });
          crashed = true;
          w.state.crash = "";
        }
      }
      expect(crashed).toBe(true);
      expect(w.effects.slice().sort()).toEqual(wanted.slice().sort());
      expect([...w.cash.players, w.cash.pool, w.cash.vault]).toEqual(
        expected.map((x) => BigInt(x * 1000000)),
      );
      expect([
        w.cash.reserved,
        w.current().reserveLeft,
        w.snapshot.vault,
        ...w.snapshot.balances,
        ...w.current().owed,
      ]).toEqual(Array(7).fill(0n));
    });
  }
}
for (const phase of ["before", "after"]) {
  it.each(["expireRoom", "release0", "release1", "sweep0", "sweep1", "sweepRoom"])(
    `${phase} %s retries only outstanding work`,
    async (action) => {
      const w = await start(action === "expireRoom" ? 0 : 2);
      if (action === "expireRoom") w.state.clock = w.current().joinCutoff + 1n;
      else {
        w.state.clock = w.current().requestCutoff + 1n;
        await step(w);
        await step(w);
        w.arrive(0);
        w.arrive(1);
        w.snapshot.balances = [10n, 20n];
        w.snapshot.vault += 30n;
      }
      w.state.crash = `${phase} ${action}`;
      if (action.startsWith("sweep") && action !== "sweepRoom") await step(w);
      await expect(step(w)).rejects.toMatchObject({ name: "Crash" });
      w.state.crash = "";
      for (let i = 0; i < 4; i++) await step(w);
      expect(count(w, action)).toBe(1);
      expect(w.cash.players).toEqual([100000000n, 100000000n]);
      expect(w.cash.pool).toBe(action === "expireRoom" ? 300000000n : 225000060n);
      expect([...w.locations.values()].every((c) => c.owner === w.parties.treasury)).toBe(true);
    },
  );
}
it("keeps a late Card for the Compensated assignee until GivenUp", async () => {
  const w = await start(3);
  w.assign();
  await step(w);
  w.state.clock += 8101n;
  await step(w);
  await step(w);
  const card = w.arrive(1);
  await step(w);
  expect(count(w, "release1")).toBe(0);
  w.current().slots[1].state = "GivenUp";
  await step(w);
  expect(w.locations.get(card)?.owner).toBe(w.parties.treasury);
});
it("sweeps only spent funds and preserves each Entry", async () => {
  const w = await start(1);
  w.refused.add("pay1");
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  w.snapshot.balances[0] = 50n;
  w.snapshot.vault += 100n;
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  expect(w.snapshot.balances).toEqual([0n, 50000000n]);
  expect(w.snapshot.vault).toBe(75000000n);
  expect(w.cash.pool).toBe(225000150n);
});

it("a proven delivery resolves a lost opening reply even when the Vault status is unknown", async () => {
  const w = await start(3);
  w.assign();
  w.state.crash = "after openPack0";
  await expect(step(w)).rejects.toMatchObject({ name: "Crash" });
  w.state.crash = "";
  w.state.uncertain = true;
  const card = w.arrive(0);
  await step(w);
  expect(w.locations.get(card)?.owner).toBe(offer.first.player);
  expect(count(w, "openPack0")).toBe(1);
});
it("binds an interrupted reservation to the original Pack", async () => {
  const w = await fakeRoom();
  w.state.crash = "after generate0";
  await expect(create(w)).rejects.toMatchObject({ name: "Crash" });
  w.state.crash = "";
  await expect(
    createRoomRunner(w.deps).create({ ...offer, packs: [offer.packs[1], offer.packs[0]] }),
  ).rejects.toMatchObject({ name: "PackChanged" });
  expect(w.effects).toEqual(["generate0"]);
});
it("leaves a late Legacy Card in its Compensated Slot", async () => {
  const w = await start(3);
  w.assign();
  await step(w);
  w.state.clock += 8101n;
  await step(w);
  await step(w);
  const card = w.arrive(0, "legacy");
  await step(w);
  expect(w.alerts).toEqual([]);
  expect(w.locations.get(card)?.owner).toBe(await findSlotAddress(await findRoomAddress(offer.roomId), 0));
  expect(w.current().slots[0].state).toBe("Compensated");
});

it("rejects both stored answers three hours after a crash before openRoom", async () => {
  const w = await fakeRoom();
  w.state.crash = "before openRoom";
  await expect(create(w)).rejects.toMatchObject({ name: "Crash" });
  w.state.crash = "";
  w.state.clock += 10800n;
  await expect(create(w)).rejects.toMatchObject({ name: "PackAnswerStale" });
  expect(w.effects).toEqual(["generate0", "generate1"]);
  expect(w.cash.players).toEqual([100000000n, 100000000n]);
});
it("checks the first request time again after a slow second answer", async () => {
  const w = await fakeRoom();
  const generate = w.deps.vault.generatePack;
  w.deps.vault.generatePack = async (slot, code) => {
    const result = await generate(slot, code);
    w.state.clock += 61n;
    return result;
  };
  await expect(create(w)).rejects.toMatchObject({ name: "PackAnswerStale" });
  expect(w.effects).toEqual(["generate0", "generate1"]);
});
it("delivers Slot 1 while Slot 0 is still waiting for delivery", async () => {
  const w = await start(3);
  w.assign();
  await step(w);
  w.arrive(1);
  let resume = () => {};
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const delivery = w.deps.chain.delivery;
  w.deps.chain.delivery = async (slot, memo) => {
    if (memo === "cc-0") await pending;
    return delivery(slot, memo);
  };
  const run = step(w);
  try {
    await vi.waitFor(() => expect(count(w, "deliver1")).toBe(1));
  } finally {
    resume();
    await run;
  }
});
it.each(["Unwound", "GivenUp"])("a frozen debt cannot prevent a %s Treasury release", async (branch) => {
  const w = await start(branch === "Unwound" ? 2 : 3);
  if (branch === "Unwound") {
    w.state.clock = w.current().requestCutoff + 1n;
    await step(w);
  } else {
    w.assign();
    w.state.clock += 8101n;
    await step(w);
    w.current().slots[0].state = "GivenUp";
  }
  const card = w.arrive(0);
  w.refused.add("owed0");
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  expect(count(w, "release0")).toBe(1);
  expect(count(w, "deliver0")).toBe(0);
  expect(w.locations.get(card)?.owner).toBe(w.parties.treasury);
  expect(w.current().owed[0]).toBeGreaterThan(0n);
});
it("refuses release before unwind and refuses any caller except the server", async () => {
  const w = await start(2);
  const card = { card: w.arrive(0), standard: "core" } as const;
  const room = await findRoomAddress(offer.roomId);
  await expect(w.deps.chain.release(room, 0, card, w.parties.server)).rejects.toMatchObject({
    name: "CardNotKasors",
  });
  w.state.clock = w.current().requestCutoff + 1n;
  await step(w);
  await expect(w.deps.chain.release(room, 0, card, second.player)).rejects.toMatchObject({
    name: "NotTheServer",
  });
  await step(w);
  expect(count(w, "release0")).toBe(1);
  await expect(w.deps.chain.release(room, 0, card, w.parties.server)).rejects.toMatchObject({
    name: "CardNotKasors",
  });
});

// Replay from the last landed effect, crossing each deadline that exists at that point.
for (const phase of ["before", "after"]) {
  const interruptions = [
    "generate0",
    "generate1",
    "openRoom",
    "joinRoom",
    "pay0",
    "pay1",
    "request",
    "openPack0",
    "openPack1",
    "deliver0",
    "deliver1",
    "compensate0",
    "compensate1",
    "owed0",
    "owed1",
    "unwind",
    "expireRoom",
    "release0",
    "release1",
    "sweep0",
    "sweep1",
    "sweepRoom",
  ];
  for (const action of interruptions) {
    const before = phase === "before";
    function restartWindows() {
      if (action.startsWith("generate") || (action === "openRoom" && before)) return ["freshness"];
      if (action === "openRoom" || (action === "joinRoom" && before) || action === "expireRoom")
        return ["join"];
      if (action === "joinRoom" || action.startsWith("pay") || (action === "request" && before))
        return ["order", "request", "limit"];
      if (action === "request" || action.startsWith("openPack")) return ["allocation", "limit"];
      return ["limit"];
    }
    const deadlines = restartWindows();
    for (const deadline of deadlines)
      it(`downtime past ${deadline} ${phase} ${action}`, async () => {
        const w = await fakeRoom();
        w.state.crash = `${phase} ${action}`;
        const treasury = action === "unwind" || action.startsWith("release") || action.startsWith("sweep");
        const missing = action.startsWith("compensate") || action.startsWith("owed");
        async function drive() {
          const r = w.snapshot.room;
          if (!r) return create(w);
          if (action === "expireRoom" && w.state.clock <= r.joinCutoff) w.state.clock = r.joinCutoff + 1n;
          if (
            treasury &&
            r.state === "Locked" &&
            w.state.clock <= r.requestCutoff &&
            r.slots.every((s) => s.state === "Paid")
          )
            w.state.clock = r.requestCutoff + 1n;
          if (
            r.state === "Requested" &&
            w.snapshot.allocation?.state === "requested" &&
            w.state.clock <= w.snapshot.allocation.terms.cutoff
          )
            w.assign();
          if (r.state === "Requested" && missing && w.state.clock <= r.slots[0].limit)
            w.state.clock = r.slots[0].limit + 1n;
          for (const i of [0, 1] as const)
            if (
              r.slots[i].state === "Paid" &&
              (r.state === "Unwound" || (!missing && count(w, `openPack${i}`)))
            )
              w.arrive(i);
          await step(w);
        }
        if (action.startsWith("sweep")) {
          await create(w);
          await step(w);
          await step(w);
          w.snapshot.balances = [1n, 1n];
          w.snapshot.vault += 1n;
        }
        await expect(
          (async () => {
            for (let i = 0; i < 12; i++) await drive();
          })(),
        ).rejects.toMatchObject({ name: "Crash" });
        w.state.crash = "";
        const r = w.snapshot.room;
        if (!r) {
          w.state.clock += 10800n;
          await expect(create(w)).rejects.toMatchObject({ name: "PackAnswerStale" });
          expect(w.cash.players).toEqual([100000000n, 100000000n]);
          expect(w.cash.pool).toBe(300000000n);
        } else {
          const times: Record<string, bigint> = {
            join: r.joinCutoff,
            order: r.orderCutoff,
            request: r.requestCutoff,
            allocation: w.snapshot.allocation?.terms.cutoff ?? 0n,
            limit: r.slots[0].limit || r.slots[1].limit || r.requestCutoff + 8100n,
          };
          w.state.clock += 1n;
          if (times[deadline] >= w.state.clock) w.state.clock = times[deadline] + 1n;
          const assigned =
            w.snapshot.allocation?.state === "assigned" ||
            (deadline === "order" && r.slots.every((s) => s.state === "Paid"));
          const paid = w.cash.vault;
          const delivered = r.slots.map((s) => s.state === "Delivered");
          for (let n = 0; n < 10; n++) await drive();
          const expected = assigned
            ? deadline !== "limit"
              ? outcomes[0][1]
              : outcomes[(delivered[0] ? 0 : 1) + (delivered[1] ? 0 : 2)][1]
            : outcomes[paid === 0n ? 4 : paid === 25000000n ? 5 : paid === 50000000n ? 6 : 7][1];
          expect([
            ...w.cash.players,
            w.cash.pool - (action.startsWith("sweep") ? 3n : 0n),
            w.cash.vault,
          ]).toEqual(expected.map((n) => BigInt(n * 1000000)));
          expect([
            w.cash.reserved,
            r.reserveLeft,
            w.snapshot.vault,
            ...w.snapshot.balances,
            ...r.owed,
          ]).toEqual(Array(7).fill(0n));
        }
        for (const name of [
          "generate0",
          "generate1",
          "pay0",
          "pay1",
          "openPack0",
          "openPack1",
          "deliver0",
          "deliver1",
        ])
          expect(count(w, name)).toBeLessThanOrEqual(1);
      });
  }
}

it("a second seat that arrives past the join cutoff is told so, and the first Entry is returned", async () => {
  const w = await start(0);
  w.state.clock = w.current().joinCutoff + 1n;
  await expect(step(w)).resolves.toBe("JoinTooLate");
  expect(count(w, "joinRoom")).toBe(0);
  expect(w.cash.players).toEqual([100000000n, 100000000n]);
});
it("refuses a hold past the Slot limit", async () => {
  const w = await start(3);
  w.assign();
  const card = w.arrive(0, "pnft");
  w.state.clock = w.current().slots[0].limit + 1n;
  await expect(
    w.deps.chain.hold(await findRoomAddress(offer.roomId), 0, { card, standard: "pnft" }),
  ).rejects.toMatchObject({ name: "PastLimit" });
});

for (const action of ["hold", "deliver", "compensate"] as const) {
  it(`fake refuses ${action} before the room requests an Assignment and while waiting for it`, async () => {
    const w = await start(2);
    const room = await findRoomAddress(offer.roomId);
    const card = { card: w.arrive(0, "legacy"), standard: "legacy" } as const;
    const run = () =>
      action === "compensate" ? w.deps.chain.compensate(room, 0) : w.deps.chain[action](room, 0, card);
    await expect(run()).rejects.toMatchObject({ name: "RoomNotRequested" });
    await step(w);
    await expect(run()).rejects.toMatchObject({ name: "NotAssigned" });
    w.snapshot.allocation = undefined;
    await expect(run()).rejects.toMatchObject({ name: "NotAssigned" });
    expect(w.current().slots[0].state).toBe("Paid");
  });
}
for (const action of ["hold", "deliver"] as const) {
  it(`fake checks the Paid Slot and limit before the recipient for ${action}`, async () => {
    const w = await start(3);
    w.assign();
    const room = await findRoomAddress(offer.roomId);
    const card = { card: w.arrive(0, "pnft"), standard: "pnft" } as const;
    const run = () => w.deps.chain[action](room, 0, card);
    w.unusable.add(0);
    w.state.clock = w.current().slots[0].limit + 1n;
    await expect(run()).rejects.toMatchObject({ name: "PastLimit" });
    w.state.clock--;
    w.unusable.clear();
    await run();
    w.unusable.add(0);
    w.state.clock++;
    await expect(run()).rejects.toMatchObject({ name: "SlotNotPaid" });
  });
}
it("fake compensates a Paid Slot exactly once and only past its limit", async () => {
  const w = await start(3);
  w.assign(1);
  const room = await findRoomAddress(offer.roomId);
  const run = () => w.deps.chain.compensate(room, 0);
  await expect(run()).rejects.toMatchObject({ name: "LimitNotReached" });
  w.state.clock = w.current().slots[0].limit;
  await expect(run()).rejects.toMatchObject({ name: "LimitNotReached" });
  w.state.clock++;
  await run();
  expect(w.current().owed).toEqual([0n, offer.packs[0].price]);
  await w.deps.chain.payOwed(room, 1);
  await expect(run()).rejects.toMatchObject({ name: "SlotNotPaid" });
  expect(w.current().owed).toEqual([0n, 0n]);
});
it.each(["Held", "Delivered", "Released", "Unpaid", "GivenUp"] as const)(
  "fake refuses compensation for a %s Slot",
  async (state) => {
    const w = await start(3);
    w.assign();
    w.current().slots[0].state = state;
    w.state.clock = w.current().slots[0].limit + 1n;
    await expect(w.deps.chain.compensate(await findRoomAddress(offer.roomId), 0)).rejects.toMatchObject({
      name: "SlotNotPaid",
    });
    expect(w.current().owed).toEqual([0n, 0n]);
  },
);
it.each(["reserveLeft", "reserved"] as const)(
  "fake refuses to spend more than %s without changing the Slot or funds",
  async (balance) => {
    const w = await start(3);
    w.assign();
    const room = await findRoomAddress(offer.roomId);
    const card = w.arrive(0);
    if (balance === "reserveLeft") w.current().reserveLeft = 0n;
    else w.cash.reserved = 0n;
    const before = structuredClone([w.snapshot, w.cash, w.locations]);
    await expect(w.deps.chain.deliver(room, 0, { card, standard: "core" })).rejects.toMatchObject({
      name: "ReserveSpent",
    });
    expect([w.snapshot, w.cash, w.locations]).toEqual(before);
    w.state.clock = w.current().slots[0].limit + 1n;
    await w.deps.chain.compensate(room, 0);
    const owed = structuredClone([w.snapshot, w.cash]);
    await expect(w.deps.chain.payOwed(room, 0)).rejects.toMatchObject({ name: "ReserveSpent" });
    expect([w.snapshot, w.cash]).toEqual(owed);
  },
);
it("enables room creation only for the runner given open: true", async () => {
  gate.open = false;
  const w = await fakeRoom();
  await createRoomRunner(w.deps, { open: true }).create(offer);
  expect(count(w, "openRoom")).toBe(1);
  await expect(create(w)).rejects.toMatchObject({ name: "FundedRoomsClosed" });
});
it("retries a waiting Pack on the next step after restart without reopening the sibling", async () => {
  const w = await start(3);
  w.assign();
  const open = w.deps.vault.openPack;
  let waiting = true;
  w.deps.vault.openPack = async (memo) => {
    if (waiting && memo === "cc-0") throw Object.assign(Error(), { name: "PackPaymentNotSeen" });
    await open(memo);
  };
  await step(w);
  expect((await w.deps.store.read(await findRoomAddress(offer.roomId), 0)).opening).toBe(false);
  expect(count(w, "openPack1")).toBe(1);
  w.state.uncertain = true;
  waiting = false;
  await step(w);
  expect(count(w, "openPack0")).toBe(1);
  expect(count(w, "openPack1")).toBe(1);
});
it("keeps an opening uncertain on a timeout", async () => {
  const w = await start(3);
  w.assign();
  w.arrive(1);
  const open = vi.fn().mockRejectedValue(Object.assign(Error(), { name: "TimeoutError" }));
  w.deps.vault.openPack = open;
  await expect(step(w)).rejects.toMatchObject({ name: "TimeoutError" });
  w.state.uncertain = true;
  await expect(step(w)).rejects.toMatchObject({ name: "PackOpenUncertain" });
  expect(open).toHaveBeenCalledTimes(1);
});
