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
it.each(["pnft", "legacy", "compressed"] as const)(
  "alerts on %s and compensates only after the Slot limit",
  async (standard) => {
    const w = await start(3);
    w.assign();
    await step(w);
    const card = w.arrive(0, standard);
    w.arrive(1);
    await step(w);
    expect(w.alerts).toContain(`0/UnsupportedCard/${card}`);
    expect(w.current().slots.map((s) => s.state)).toEqual(["Paid", "Delivered"]);
    w.state.clock = w.current().slots[0].limit + 1n;
    await step(w);
    await step(w);
    expect(w.cash.players[0]).toBe(87500000n);
    expect(count(w, "deliver0")).toBe(0);
  },
);
it("checks the current owner and the Vault's delivery memo independently", async () => {
  const w = await start(3);
  w.assign();
  await step(w);
  w.arrive(0, "core", second.player);
  w.arrive(1, "core", undefined, "unrelated");
  await step(w);
  expect(w.alerts.map((s) => s.split("/")[1])).toEqual(["CardNotInSlot", "UnprovenDelivery"]);
  expect(w.effects.slice(-2)).toEqual(["openPack0", "openPack1"]);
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
        w.current().held,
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
it("alerts on an unsupported Card first seen after compensation", async () => {
  const w = await start(3);
  w.assign();
  await step(w);
  w.state.clock += 8101n;
  await step(w);
  await step(w);
  const card = w.arrive(0, "legacy");
  await step(w);
  expect(w.alerts).toContain(`0/UnsupportedCard/${card}`);
  expect(w.current().slots[0].state).toBe("Compensated");
});
