import { expect, it } from "vitest";
import { createRoomRunner } from "@/server/rooms/runner";
import { battleOffer, elsewhere, fakeRoom, offer, parties, second } from "./funded-room-fake";

type World = Awaited<ReturnType<typeof fakeRoom>>;
type I = 0 | 1;
const seats = [0, 1] as const;
const switches = { open: true, battles: true };
const create = (w: World) => createRoomRunner(w.deps, switches).create(battleOffer);
const step = (w: World) => createRoomRunner(w.deps, switches).step(battleOffer.roomId, second);
const count = (w: World, name: string) => w.effects.filter((e) => e === name).length;
const usdc = (...amounts: number[]) => amounts.map((n) => BigInt(n) * 1000000n);
const purses = (w: World) => [...w.cash.players, w.cash.pool, w.cash.vault];
const players = [offer.first.player, second.player];
async function start(change?: (w: World) => void) {
  const w = await fakeRoom(battleOffer);
  change?.(w);
  await create(w);
  return w;
}
async function steps(w: World, n: number) {
  for (let i = 0; i < n; i++) await step(w);
}
/** Both Entries and both Packs paid, nothing opened. */
async function begun(change?: (w: World) => void) {
  const w = await start(change);
  await steps(w, 2);
  expect(w.current().state).toBe("Battle");
  return w;
}
const passCutoff = (w: World) => {
  w.state.clock = w.current().slots[0].limit - 3600n + 61n;
};
const passLimit = (w: World) => {
  w.state.clock = w.current().slots[0].limit + 1n;
};
const owners = (w: World) => [...w.locations.values()].map(({ owner }) => owner);
const nothingHeld = (w: World) =>
  expect([w.cash.reserved, w.current().reserveLeft, w.snapshot.vault, ...w.snapshot.balances]).toEqual(
    usdc(0, 0, 0, 0, 0),
  );

it("asks for no Pack while Battles are closed, even with paid rooms open", async () => {
  const w = await fakeRoom(battleOffer);
  const closed = createRoomRunner(w.deps, { open: true, battles: false });
  await expect(closed.reserve(battleOffer)).rejects.toMatchObject({ name: "PackBattlesClosed" });
  await expect(createRoomRunner(w.deps, { open: true }).reserve(battleOffer)).rejects.toMatchObject({
    name: "PackBattlesClosed",
  });
  expect(w.effects).toEqual([]);
});
it("finishes a Battle already paid for after the switch closes", async () => {
  const w = await begun();
  const closed = createRoomRunner(w.deps, { open: false, battles: false });
  for (let i = 0; i < 4; i++) await closed.step(battleOffer.roomId);
  expect(w.current().slots.map((s) => s.state)).toEqual(["Delivered", "Delivered"]);
});
it("opens no room when the two Packs were sold on different terms", async () => {
  const w = await fakeRoom(battleOffer);
  w.state.terms[1] = `v2:c${"b".repeat(64)}`;
  await expect(create(w)).rejects.toMatchObject({ name: "PackTermsDiffer" });
  expect(w.snapshot.room).toBeUndefined();
  expect(w.cash.players).toEqual(usdc(100, 100));
});
it("opens no Pack before both are paid for", async () => {
  const w = await start();
  await step(w);
  w.refused.add("pay1");
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  expect(w.effects.filter((e) => e.startsWith("openPack"))).toEqual([]);
  w.refused.clear();
  await steps(w, 2);
  expect(w.effects.filter((e) => e.startsWith("openPack")).sort()).toEqual(["openPack0", "openPack1"]);
});
it("hands over nothing while one value is missing, then both Cards to the higher one", async () => {
  const w = await begun((w) => {
    w.pulls[1].signed = false;
  });
  await steps(w, 4);
  expect(w.current().values).toEqual([31000000n, 0n]);
  expect(w.effects.filter((e) => e.startsWith("deliver"))).toEqual([]);
  w.pulls[1].signed = true;
  await steps(w, 2);
  expect(owners(w)).toEqual([players[0], players[0]]);
  expect(count(w, "request")).toBe(0);
});

type Ending = {
  change?: (w: World) => void;
  /** Ana, Ben, the pool and the Vault, in USDC. */
  ends: number[];
  cards: (string | undefined)[];
  /** What runs out: the time to pay for the Packs, for values, or for Cards. */
  waits?: "orders" | "values" | "cards";
  /** What changes once that time has run out. */
  later?: (w: World) => void;
};
const pull = (i: I, change: Partial<World["pulls"][I]>) => (w: World) => {
  Object.assign(w.pulls[i], change);
};
const both = (...changes: ((w: World) => void)[]) => {
  return (w: World) => {
    for (const change of changes) change(w);
  };
};
const [ana, ben] = players;
const undelivered = (w: World) => {
  w.refused.add("deliver0").add("deliver1");
};
/** The approved note's table of endings. */
const endings: Record<string, Ending> = {
  "Ana's value is higher": { ends: [75, 75, 300, 50], cards: [ana, ana] },
  "Ben's value is higher": {
    change: pull(1, { price: 200000000n }),
    ends: [75, 75, 300, 50],
    cards: [ben, ben],
  },
  "the values are equal": {
    change: pull(1, { price: 31000000n }),
    ends: [75, 75, 300, 50],
    cards: [ana, ben],
  },
  "Ben's Card is elsewhere and higher": {
    change: pull(1, { price: 200000000n, to: "elsewhere" }),
    ends: [75, 100, 275, 50],
    cards: [ben, elsewhere],
    waits: "cards",
  },
  "Ben's Card is elsewhere and lower": {
    change: pull(1, { to: "elsewhere" }),
    ends: [100, 75, 275, 50],
    cards: [ana, elsewhere],
    waits: "cards",
  },
  "Ana wins and neither Card is sent in time": {
    change: undelivered,
    ends: [125, 75, 250, 50],
    cards: [undefined, undefined],
    waits: "cards",
  },
  "Ben wins and neither Card is sent in time": {
    change: both(undelivered, pull(1, { price: 200000000n })),
    ends: [75, 125, 250, 50],
    cards: [undefined, undefined],
    waits: "cards",
  },
  "a value is missing and both Cards arrived": {
    change: pull(1, { signed: false }),
    ends: [75, 75, 300, 50],
    cards: [ana, ben],
    waits: "values",
  },
  "Ben's Pack never opens": {
    change: pull(1, { to: "nowhere" }),
    ends: [75, 100, 275, 50],
    cards: [ana],
    waits: "cards",
  },
  "Ben's Card is elsewhere and nobody proves it": {
    change: pull(1, { to: "elsewhere", signed: false }),
    ends: [75, 100, 275, 50],
    cards: [ana, elsewhere],
    waits: "cards",
  },
  "Ben's Pack is never paid for, and Ana's Card comes after the room is over": {
    change: (w) => w.refused.add("pay1"),
    later: (w) => w.arrive(0),
    ends: [100, 100, 275, 25],
    cards: [parties.treasury],
    waits: "orders",
  },
  "the winner's wallet refuses the second Card until later": {
    change: both(pull(0, { standard: "pnft" }), pull(1, { standard: "pnft" }), (w) => w.unusable.add(1)),
    later: (w) => w.unusable.clear(),
    ends: [75, 75, 300, 50],
    cards: [ana, ana],
  },
  "neither Pack opens": {
    change: both(pull(0, { to: "nowhere" }), pull(1, { to: "nowhere" })),
    ends: [100, 100, 250, 50],
    cards: [],
    waits: "cards",
  },
};
/** Runs a Battle to its end, letting its time run out where the ending needs it. Refusals and crashes are retried. */
async function play(w: World, { waits, later }: Ending) {
  let crashed = false;
  const run = async (n: number) => {
    for (let i = 0; i < n; i++)
      try {
        if (!w.snapshot.room) await create(w);
        else await step(w);
      } catch (e) {
        if (w.state.crash !== "halted") {
          if (e instanceof Error && ["Refused", "PACK_NOT_COVERED"].includes(e.name)) continue;
          throw e;
        }
        crashed = true;
        w.state.crash = "";
      }
  };
  await run(9);
  if (waits === "orders") {
    w.state.clock = w.current().orderCutoff + 1n;
    await run(5);
  } else if (waits) {
    passCutoff(w);
    await run(5);
  }
  if (waits === "cards") {
    passLimit(w);
    await run(6);
  }
  if (later) {
    later(w);
    await run(5);
  }
  return crashed;
}
async function wantedOf(ending: Ending) {
  const w = await fakeRoom(battleOffer);
  ending.change?.(w);
  await play(w, ending);
  return w.effects;
}
for (const [name, ending] of Object.entries(endings)) {
  it(`${name}: the money and the Cards end as the rules say`, async () => {
    const w = await fakeRoom(battleOffer);
    ending.change?.(w);
    await play(w, ending);
    expect(purses(w)).toEqual(usdc(...ending.ends));
    expect(owners(w)).toEqual(ending.cards.map((card, i) => card ?? w.slots[i]));
    nothingHeld(w);
  });
  it(`${name}: a crash before or after any step, then a restart, does each thing once`, async () => {
    const wanted = await wantedOf(ending);
    expect(new Set(wanted).size).toBe(wanted.length);
    for (const action of wanted)
      for (const phase of ["before", "after"]) {
        const w = await fakeRoom(battleOffer);
        ending.change?.(w);
        w.state.crash = `${phase} ${action}`;
        expect(await play(w, ending), `${phase} ${action}`).toBe(true);
        // Two prices owed to one winner can be paid together or one after the other. The purses below say how much.
        const once = w.effects.filter((e, at, all) => !e.startsWith("owed") || all.indexOf(e) === at);
        expect(once.sort(), `${phase} ${action}`).toEqual(wanted.slice().sort());
        expect(purses(w), `${phase} ${action}`).toEqual(usdc(...ending.ends));
        nothingHeld(w);
      }
  });
}
it.each([
  [[], [100, 100, 300, 0]],
  [[0], [100, 100, 275, 25]],
] as const)("gives both Entries back when only Packs %j are paid for, and opens none", async (paid, ends) => {
  const w = await start();
  await step(w);
  for (const i of seats) if (!(paid as readonly number[]).includes(i)) w.refused.add(`pay${i}`);
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  w.state.clock = w.current().orderCutoff + 1n;
  await steps(w, 4);
  expect(purses(w)).toEqual(usdc(...ends));
  expect(w.effects.filter((e) => /openPack|value/.test(e))).toEqual([]);
  if (!paid.length) return;
  w.arrive(0);
  await steps(w, 2);
  expect(owners(w)).toEqual([w.parties.treasury]);
});
for (const standard of ["core", "pnft", "legacy", "compressed"] as const)
  it(`gives the winner both ${standard} Cards`, async () => {
    const w = await begun(both(pull(0, { standard }), pull(1, { standard })));
    await steps(w, 5);
    expect(owners(w)).toEqual([ana, ana]);
  });
it.each(["pnft", "legacy"] as const)(
  "keeps a %s the winner's wallet refuses, for the winner alone",
  async (standard) => {
    const w = await begun(both(pull(0, { standard }), pull(1, { standard })));
    w.unusable.add(1);
    await steps(w, 5);
    expect(w.current().slots.map((s) => s.state)).toEqual(["Delivered", "Held"]);
    passLimit(w);
    await steps(w, 2);
    w.unusable.clear();
    await steps(w, 2);
    expect(owners(w)).toEqual([ana, ana]);
    expect(count(w, "send1")).toBe(1);
    expect(purses(w)).toEqual(usdc(75, 75, 300, 50));
  },
);
it("tries a stuck second handover again for the same winner", async () => {
  const w = await begun();
  w.refused.add("deliver1");
  await steps(w, 2);
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  passCutoff(w);
  w.refused.clear();
  await step(w);
  expect(owners(w)).toEqual([ana, ana]);
  expect([count(w, "deliver0"), count(w, "deliver1")]).toEqual([1, 1]);
});
it("delivers the Card the program wrote down when the Vault's own delivery cannot be proved", async () => {
  const w = await begun();
  await steps(w, 2);
  expect(w.current().values).toEqual([31000000n, 22000000n]);
  w.deps.chain.delivery = async () => undefined;
  await steps(w, 2);
  expect(owners(w)).toEqual([ana, ana]);
});
it("says when a Pack's Card went somewhere else first, and still submits its value", async () => {
  const w = await begun(pull(1, { to: "elsewhere" }));
  await steps(w, 3);
  expect(w.alerts).toContainEqual(expect.stringMatching(/^1\/FirstRecipientNotSlot\//));
  expect(w.alerts).toContainEqual(expect.stringMatching(/^1\/CardNotInSlot\//));
  expect(w.current().values).toEqual([31000000n, 22000000n]);
});
it("submits a price it already has when the Vault stops answering", async () => {
  const w = await begun();
  await step(w);
  w.refused.add("value0").add("value1");
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  w.pulls[0].signed = w.pulls[1].signed = false;
  w.refused.clear();
  await step(w);
  expect(w.current().values).toEqual([31000000n, 22000000n]);
});
it("submits a value until the last second and never after it", async () => {
  const w = await begun(both(pull(0, { signed: false }), pull(1, { signed: false })));
  await steps(w, 2);
  w.pulls[0].signed = w.pulls[1].signed = true;
  w.refused.add("value1");
  w.state.clock = w.current().slots[0].limit - 3600n;
  await expect(step(w)).rejects.toMatchObject({ name: "Refused" });
  expect(w.current().values).toEqual([31000000n, 0n]);
  w.refused.clear();
  w.state.clock++;
  await step(w);
  expect(w.current().values).toEqual([31000000n, 0n]);
  // A value sent in the last second may still be on its way, so nobody is called the owner yet.
  expect(w.effects.filter((e) => e.startsWith("deliver"))).toEqual([]);
  passCutoff(w);
  await step(w);
  expect(owners(w)).toEqual([ana, ben]);
});
it("marks the room when the Vault names a Pack another way, and ends as no Battle", async () => {
  const w = await begun((w) => {
    w.state.memoFormat = "new";
  });
  await steps(w, 3);
  expect(w.alerts).toContainEqual(expect.stringMatching(/\/QuoteMemoMismatch\//));
  expect((await w.deps.store.read(w.room, 0)).memoMismatch).toBe(true);
  passCutoff(w);
  await steps(w, 2);
  expect(owners(w)).toEqual([ana, ben]);
});
it("asks again for an opening answer it lost, when the Card is not in its Slot either", async () => {
  const w = await begun(pull(1, { to: "elsewhere" }));
  await step(w);
  const { receipt: _, ...kept } = await w.deps.store.read(w.room, 1);
  await w.deps.store.save(w.room, 1, kept);
  await steps(w, 2);
  expect(w.current().values).toEqual([31000000n, 22000000n]);
  expect(count(w, "openPack1")).toBe(1);
});
it("does not stop Battles over a price asked before the opening is final", async () => {
  const w = await begun((w) => {
    w.state.memoFormat = "earlier Pack";
  });
  const { delivery } = w.deps.chain;
  w.deps.chain.delivery = async () => undefined;
  await steps(w, 3);
  expect((await w.deps.store.read(w.room, 0)).memoMismatch).toBeUndefined();
  w.deps.chain.delivery = delivery;
  w.state.memoFormat = "buyback";
  await step(w);
  expect(w.current().values).toEqual([31000000n, 22000000n]);
});
