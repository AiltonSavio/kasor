import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUBBLEGUM_PROGRAM_ADDRESS } from "@kasor/sdk";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { newestPull } from "@/server/checkout/gameSale";
import { checkoutRecords, closeCheckout, handleCheckout } from "@/server/checkout/runtime";
import { createCheckoutSessions } from "@/server/checkout/session";
import { runnerKey } from "@/server/packSplit/pages";
import type { Decided, SplitView } from "@/server/packSplit/runner";
import { splitPurchase, splitSales } from "@/server/packSplit/sales";
import { splitOutcomes } from "@/server/packSplit/summaries";
import {
  ANA,
  BEN,
  CARD,
  CC_PAYER,
  current,
  delivered,
  FROG,
  ok,
  publicWorld,
  purchase,
  SALE_1,
  sale,
  T0,
  USDC,
} from "./helpers/checkout";

const SPLIT = "5BFX9cqpSCYZVtG3jgHHhobWtfNbKGi7b9dRHy69Tc2o";
const LATER = "EywQVc1chpnurPqPjzEBTHwcUvi1rcpjrt2MWFvtaPBr";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const page = { network: "devnet", mint: FROG, page: "page-1", revision: 1, source: "page" } as const;
const view: SplitView = {
  context: page,
  address: SPLIT,
  id: 51n,
  state: "Paid",
  machine: "pokemon_50",
  question: "types",
  bounds: [],
  buybackBps: 8_500,
  ccFeePayer: "Payer11111111111111111111111111111111111111",
  pot: 50_000_000n,
  answers: [
    { price: 27_790_000n, holder: ANA, refunded: false },
    { price: 22_210_000n, holder: BEN, refunded: false },
  ],
  memo: "cc-1:open",
  joinDeadline: 0,
  buyDeadline: 0,
  decideDeadline: 0,
};
const handedOver: Decided = {
  answer: 0,
  card: { address: CARD, standard: "core" },
  rarity: "Uncommon",
  value: { cents: 10_600 } as Decided["value"],
  deliverySignature: "delivery-1",
  handover: "handover-1",
};

let world: ReturnType<typeof setUp>;
function setUp() {
  const { w, depsOf } = publicWorld();
  const dir = mkdtempSync(join(tmpdir(), "split-sale-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const outcomes = splitOutcomes(join(dir, "outcomes.jsonl"));
  const deps = depsOf();
  /** What the network says: who has each Card, and when each transaction and each Split's last one landed. */
  const chain = {
    holders: { [CARD]: ANA } as Record<string, string | undefined>,
    landed: { "handover-1": T0 } as Record<string, number | undefined>,
    moved: {} as Record<string, number | undefined>,
    signed: {} as Record<string, string[]>,
  };
  const alerts: unknown[][] = [];
  const names: Record<string, string | undefined> = { [CARD]: "2022 #TG05 Full Art/Pikachu PSA 8" };
  /** Collector Crypt's public record of a Card. */
  const record = async (card: string) => {
    const name = names[card];
    if (!name) throw new Error("the record could not be read");
    return { name, imageUrl: null };
  };
  const start = () =>
    splitSales({
      outcomes,
      signed: (split) => chain.signed[split] ?? [],
      store: () => deps.store,
      holderOf: async (card) => chain.holders[card],
      landedAt: async (signature) => chain.landed[signature],
      movedAt: async (split) => chain.moved[split],
      now: () => w.now,
      alert: (...said) => alerts.push(said),
    });
  const sessions = createCheckoutSessions({
    ...deps,
    purchaseOf: async (id) => (await splitPurchase(outcomes, id, record)) ?? w.purchases.get(id),
    purchaseWithCard: async (card) => {
      const id = await deps.purchaseWithCard(card);
      const bought = id ? w.purchases.get(id) : undefined;
      const pull = id && bought ? { id, at: bought.createdAt ?? 0, slot: null } : undefined;
      return newestPull(deps.store, card, pull, async () => undefined);
    },
  });
  /** A Split hands its Card over, and the server looks at its finished Splits once. */
  async function win(over: Partial<SplitView> = {}, decided: Decided = handedOver) {
    outcomes.put({ ...view, ...over }, decided);
    await start()();
  }
  return { w, chain, names, alerts, outcomes, sessions, start, win, store: deps.store };
}
beforeEach(() => {
  world = setUp();
});
const originOf = async (card = CARD) => ok(await world.sessions.cardOrigin(card)).origin;
const cardsOf = async (wallet: string) => ok(await world.sessions.cardsOf(wallet)).cards;

it("names the page's token, the Pack and the rarity on the winner's Card, to anyone, and on her Cards alone", async () => {
  expect(await originOf()).toBeNull();
  await world.win();
  const origin = { card: CARD, session: expect.stringMatching(/^[0-9a-f]{32}$/), token: FROG, page: null };
  expect(await originOf()).toEqual({
    ...origin,
    pull: { wallet: ANA, pack: "pokemon_50", rarity: "Uncommon", insuredValue: 106 },
  });
  expect(await cardsOf(ANA)).toEqual([origin]);
  expect(await cardsOf(BEN)).toEqual([]);
});

const reopen = async () => {
  const id = (await originOf())?.session;
  if (!id) throw new Error("no checkout names this Card");
  return current(world.sessions, id);
};
const noPage = { context: undefined, address: LATER };
const later: Decided = { ...handedOver, handover: "handover-2" };

it("holds her Card as kept, with no price she did not pay, and lists nothing as unfinished", async () => {
  await world.win();
  expect(world.sessions.read(await reopen())).toMatchObject({
    kind: "public",
    state: "kept",
    wallet: ANA,
    destination: FROG,
    pack: { code: "pokemon_50", price: undefined },
    card: { address: CARD, name: "2022 #TG05 Full Art/Pikachu PSA 8" },
  });
  expect(ok(await world.sessions.ofWallet(ANA)).sessions).toEqual([]);
});

it("takes the sale the winner's wallet signed, and no other Player's", async () => {
  await world.win();
  world.w.sales.set("Bens", sale({ signers: [BEN], usdcChange: { [BEN]: 31_000_000n } }));
  expect(await world.sessions.reportSold(await reopen(), "Bens", true)).toMatchObject({
    code: "SALE_NOT_THIS_WALLET",
  });
  world.w.sales.set(SALE_1, sale());
  await world.sessions.reportSold(await reopen(), SALE_1, true);
  expect(world.sessions.read(await reopen())).toMatchObject({
    state: "sold",
    sale: { signature: SALE_1, amount: "31000000" },
  });
});

it("names no token for a Split with no page, also when the same Card was won for a token before", async () => {
  await world.win();
  const old = await reopen();
  world.chain.signed[LATER] = ["handover-2"];
  world.chain.landed["handover-2"] = T0 + 1_000;
  await world.win(noPage, later);
  expect(await originOf()).toMatchObject({ token: null, pull: { wallet: ANA, rarity: "Uncommon" } });
  expect(await cardsOf(ANA)).toMatchObject([{ card: CARD, token: null }]);
  world.w.sales.set(SALE_1, sale());
  expect(await world.sessions.reportSold(old, SALE_1, true)).toMatchObject({ code: "SESSION_ENDED" });
});

it("names the token the winner plays for, not the one the Split was opened for, and pays no page owner", async () => {
  const seats = view.answers.map((a, i) => (i === 0 ? { ...a, token: WIF } : a));
  await world.win({ answers: seats });
  expect(await originOf()).toMatchObject({ token: WIF, pull: { wallet: ANA } });
  expect(await world.sessions.ownerRecord()).toEqual([]);
});

it("names no token while the winner's cannot be told", async () => {
  world.chain.signed[SPLIT] = ["handover-1"];
  await world.win({ answers: view.answers.map((a) => ({ ...a, tokenUnread: true })) });
  expect(await originOf()).toMatchObject({ token: null });
});

it("names no token for a page of SOL or USDC, which a checkout does not sell into", async () => {
  for (const [i, mint] of ["So11111111111111111111111111111111111111112", USDC].entries()) {
    await world.win({ address: [SPLIT, LATER][i], context: { ...page, mint } });
    expect(await originOf()).toMatchObject({ token: null });
  }
});

it("names no token for a Card its winner no longer has", async () => {
  world.chain.holders[CARD] = BEN;
  await world.win();
  expect(await originOf()).toMatchObject({ token: null });
});

it("lets the newest pull decide, across a Purchase, a room and a Split", async () => {
  const { w, win, chain, store } = world;
  const bought = (createdAt: number) =>
    purchase({ payment: "paid", hold: "used", card: delivered, delivered: true, createdAt });
  const room = (n: string, at: number) =>
    store.openKept(
      {
        id: n.repeat(32),
        wallet: BEN,
        destination: USDC,
        packs: [],
        purchaseId: `room:${n.repeat(64)}:0:1:${CARD}`,
        secretHash: "s",
      },
      at,
    );
  w.purchases.set("before", bought(T0 - 2_000));
  room("a", T0 - 1_000);
  await win();
  expect(await originOf()).toMatchObject({ token: FROG });
  room("b", T0 + 1_000);
  expect(await originOf()).toMatchObject({ session: "b".repeat(32) });
  chain.landed["handover-2"] = T0 + 2_000;
  await win({ address: LATER }, later);
  expect(await originOf()).toMatchObject({ token: FROG });
  w.purchases.set("after", bought(T0 + 3_000));
  expect(await originOf()).toBeNull();
  expect(await cardsOf(ANA)).toEqual([]);
});

it("counts no Pack for the token and owes its page's owner nothing", async () => {
  world.w.now = T0 + 60_000;
  await world.win();
  expect(await originOf()).toMatchObject({ token: FROG });
  expect(await world.sessions.discovery()).toEqual([]);
  expect(await world.sessions.ownerRecord()).toEqual([]);
  expect(await world.sessions.record()).toEqual([]);
});

it("waits until the network shows the Card with its winner, then opens one checkout however often it looks", async () => {
  const { chain, start } = world;
  chain.holders[CARD] = SPLIT;
  await world.win();
  expect(await originOf()).toBeNull();
  chain.holders[CARD] = ANA;
  chain.landed = {};
  await start()();
  expect(await originOf()).toBeNull();
  chain.landed = { "handover-1": T0 };
  const tick = start();
  await tick();
  const first = (await reopen()).s;
  await tick();
  await start()();
  expect((await reopen()).s).toEqual(first);
});

it("dates an unscored Split by the handover on file that landed, not by one that failed", async () => {
  const { chain } = world;
  chain.signed[SPLIT] = ["failed", "handover-9"];
  chain.landed = { "handover-9": T0 - 5_000 };
  chain.moved[SPLIT] = T0 + 9_000;
  await world.win({}, { ...handedOver, value: undefined, handover: undefined } as Decided);
  expect((await reopen()).s.createdAt).toBe(T0 - 5_000);
});

it("dates a Split read back from the chain by its account's last transaction, and shows the rarity as unknown", async () => {
  world.chain.moved[SPLIT] = T0 + 9_000;
  await world.win({ state: "Done" }, { answer: 0, card: { address: CARD } });
  expect((await reopen()).s.createdAt).toBe(T0 + 9_000);
  expect((await originOf())?.pull).toEqual({ wallet: ANA, pack: "pokemon_50" });
});

it("opens nothing for a reimbursed Split", async () => {
  world.outcomes.put({ ...view, state: "Reimbursed" });
  await world.start()();
  expect(world.alerts).toEqual([]);
  expect(await cardsOf(ANA)).toEqual([]);
});

it("says once that a Card is found nowhere for an hour, and looks again after a restart", async () => {
  const { chain, w, alerts, start } = world;
  chain.holders = {};
  world.outcomes.put(view, handedOver);
  const tick = start();
  await tick();
  w.now += 3_600_001;
  await tick();
  await tick();
  expect(alerts).toEqual([["split-card-without-checkout", { split: SPLIT, card: CARD }]]);
  chain.holders[CARD] = ANA;
  await start()();
  expect(await originOf()).toMatchObject({ token: FROG });
});

it("takes the winner's sale of a compressed Card", async () => {
  await world.win({}, { ...handedOver, card: { address: CARD, standard: "compressed" } });
  const accounts = ["config", "tree", "authority", ANA, ANA, CC_PAYER];
  const instructions = [{ program: BUBBLEGUM_PROGRAM_ADDRESS, accounts, compressedCard: CARD }];
  world.w.sales.set(SALE_1, sale({ instructions }));
  await world.sessions.reportSold(await reopen(), SALE_1, true);
  expect(world.sessions.read(await reopen())).toMatchObject({ state: "sold" });
});

it("sells for the token of a page nobody has published", async () => {
  await world.win({ context: { ...page, page: "", revision: 0 } });
  expect(await originOf()).toMatchObject({ token: FROG, page: null });
});

it("answers for a Split's Card on the running server, from the lane's own outcomes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "split-sale-server-"));
  vi.stubEnv("CHECKOUT_DB_FILE", join(dir, "checkout.sqlite"));
  const slots = globalThis as { [runnerKey]?: unknown };
  slots[runnerKey] = { outcomes: world.outcomes };
  onTestFinished(() => {
    closeCheckout();
    delete slots[runnerKey];
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });
  world.outcomes.put(view, handedOver);
  await splitSales({
    outcomes: world.outcomes,
    signed: () => [],
    store: () => checkoutRecords()?.store,
    holderOf: async () => ANA,
    landedAt: async () => T0,
    movedAt: async () => undefined,
    now: () => T0,
    alert: (...said) => expect(said).toEqual([]),
  })();
  const asked = vi.fn(async (_url: string) =>
    Response.json({ itemName: "2022 #TG05 Full Art/Pikachu PSA 8" }),
  );
  vi.stubGlobal("fetch", asked);
  const answer = await handleCheckout(new Request(`http://localhost/api/checkout/cards/${CARD}`));
  expect(await answer.json()).toMatchObject({
    origin: { token: FROG, pull: { wallet: ANA, pack: "pokemon_50", rarity: "Uncommon" } },
  });
  const id = checkoutRecords()?.store?.newestGamePull(CARD)?.id;
  const read = await handleCheckout(new Request(`http://localhost/api/checkout/sessions/${id}`));
  const { session } = await read.json();
  expect(session.card.name).toBe("2022 #TG05 Full Art/Pikachu PSA 8");
  expect(asked.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining(`publicNft/${CARD}`)]);
});

it("still names the token and sells when the Card's record cannot be read", async () => {
  world.names[CARD] = undefined;
  await world.win();
  expect(await originOf()).toMatchObject({ token: FROG, pull: { rarity: "Uncommon" } });
  world.w.sales.set(SALE_1, sale());
  await world.sessions.reportSold(await reopen(), SALE_1, true);
  expect(world.sessions.read(await reopen())).toMatchObject({ state: "sold", card: { name: "Card" } });
});
