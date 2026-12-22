import { beforeEach, describe, expect, it } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { saleFromTransaction } from "@/server/checkout/sale";
import type { CheckoutPurchase } from "@/server/checkout/session";
import { createCheckoutSessions } from "@/server/checkout/session";
import compressed from "./fixtures/cnft-delivery-devnet.json";
import {
  ANA,
  BEN,
  CARD,
  CC_PAYER,
  CORE,
  current,
  delivered,
  FROG,
  ok,
  publicWorld,
  purchase,
  reserveFor,
  SALE_1,
  sale,
  T0,
  USDC,
} from "./helpers/checkout";

let world: ReturnType<typeof publicWorld>;
let w: typeof world.w;
const depsOf = () => world.depsOf();

let sessions: ReturnType<typeof createCheckoutSessions>;
beforeEach(() => {
  world = publicWorld();
  w = world.w;
  sessions = createCheckoutSessions(depsOf());
});
const read = async (id: string) => {
  const view = sessions.read(await current(sessions, id));
  if (!("kind" in view)) expect.fail("Expected a public session");
  return view;
};
const openFor = async (destination: string | null = FROG, wallet = ANA) => ({
  id: ok(await sessions.openPublic({ destination, wallet })).session.id,
});
const keep = async (id: string) => sessions.keep(await current(sessions, id));
const report = async (id: string, signature = SALE_1, forToken = false) =>
  sessions.reportSold(await current(sessions, id), signature, forToken);
const reserve = reserveFor(
  () => sessions,
  () => w,
);
const revealed = async (destination: string | null = FROG) => {
  const opened = await openFor(destination);
  await reserve(opened.id, "pokemon_25", "p1");
  w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1", card: delivered }));
  return opened;
};
describe("Ana opens a checkout for a token, with no App", () => {
  it("opens for her wallet and FROG, offering the Packs FROG's checkout offers now, and hands her a secret once", async () => {
    const reply = await sessions.openPublic({
      destination: FROG,
      wallet: ANA,
      source: "direct",
    });

    expect(ok(reply).secret).toMatch(/^[0-9a-f]{64}$/);
    expect(ok(reply).session).toEqual({
      id: expect.any(String),
      kind: "public",
      state: "opened",
      destination: FROG,
      wallet: ANA,
      source: "direct",
      packs: ["pokemon_25", "pokemon_50"],
    });
    expect(await read(ok(reply).session.id)).not.toHaveProperty("secret");
  });

  it("takes USDC as the destination, named by its mint or by null, and keeps null", async () => {
    expect(ok(await sessions.openPublic({ destination: null, wallet: ANA })).session).toMatchObject({
      destination: null,
      packs: ["pokemon_25", "pokemon_50"],
    });
    expect(ok(await sessions.openPublic({ destination: USDC, wallet: ANA })).session).toMatchObject({
      destination: null,
    });
  });
});
describe("paying for a Pack in Ana's checkout", () => {
  it("binds a Pack Ana reserved with her wallet, and reads paid then revealed from the purchase record", async () => {
    const { id } = await openFor();
    expect(await reserve(id, "pokemon_50", "p1")).toBeUndefined();
    w.purchases.set(
      "p1",
      purchase({ packType: "pokemon_50", payment: "paid", hold: "used", signature: "Pay1" }),
    );
    expect(await read(id)).toMatchObject({ state: "paid", pack: { code: "pokemon_50", signature: "Pay1" } });
    w.purchases.set(
      "p1",
      purchase({ packType: "pokemon_50", payment: "paid", hold: "used", card: delivered }),
    );
    expect(await read(id)).toMatchObject({ state: "revealed", card: delivered });
  });

  it("says why a paid Pack has not opened and when the money comes back, from the purchase record", async () => {
    const { id } = await openFor();
    await reserve(id, "pokemon_25", "p1");
    const stuck = { kind: "not-covered" as const, tryUntil: T0 + 7_200_000, refundBy: T0 + 11_400_000 };
    w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1", stuck }));
    expect(await read(id)).toMatchObject({ state: "paid", pack: { signature: "Pay1" }, stuck });
    expect(ok(await sessions.ofWallet(ANA)).sessions[0]).toMatchObject({ id, stuck });
    w.purchases.set("p1", purchase({ payment: "paid", hold: "used", card: delivered }));
    expect(await read(id)).not.toHaveProperty("stuck");
  });

  it("names a refunded Pack's refund instead of opening it again", async () => {
    const { id } = await openFor();
    await reserve(id, "pokemon_25", "p1");
    const stuck = { kind: "refunded" as const, refund: "Refund1" };
    w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1", stuck }));
    expect(await read(id)).toMatchObject({ state: "paid", stuck });
  });

  it("keeps a reloaded checkout off Pay until a live hold is resolved", async () => {
    const { id } = await openFor();
    await reserve(id, "pokemon_25", "only");
    expect(await read(id)).toMatchObject({ state: "opened", confirming: { code: "pokemon_25" } });
    w.purchases.set("only", purchase({ hold: "cancelled" }));
    expect((await read(id)).confirming).toBeUndefined();
  });

  it("stops a reservation if the Pack goes off sale while the seller prepares it", async () => {
    const { id } = await openFor();
    expect(await sessions.beforeReserve(id, "pokemon_25", ANA)).toBeUndefined();
    w.purchases.set("late", purchase());
    w.onSale = ["pokemon_50"];
    expect(await sessions.bindPurchase(id, "late", true, "pokemon_25")).toMatchObject({
      code: "PACK_NOT_OFFERED",
    });
    expect(await reserve(id, "pokemon_50", "next")).toBeUndefined();
  });

  it("refuses Ben's wallet, a Pack FROG no longer offers, and a Pack bound to another checkout", async () => {
    const { id } = await openFor();
    expect(await reserve(id, "pokemon_25", "p1", { wallet: BEN })).toMatchObject({ code: "NOT_THIS_WALLET" });
    w.onSale = ["pokemon_50"];
    expect(await reserve(id, "pokemon_25", "p1")).toMatchObject({ code: "PACK_NOT_OFFERED" });
    const other = await openFor();
    expect(await reserve(other.id, "pokemon_50", "p2")).toBeUndefined();
    expect(await sessions.bindPurchase(id, "p2", false, "pokemon_50")).toMatchObject({
      code: "NOT_THIS_CHECKOUT",
    });
  });

  it("binds a replayed reservation again only when it is already this checkout's, and only for the Pack asked for", async () => {
    const { id } = await openFor();
    expect(await reserve(id, "pokemon_50", "p1")).toBeUndefined();
    expect(await reserve(id, "pokemon_50", "p1", { created: false })).toBeUndefined();
    // Ana switched to the $25 Pack and replayed her attempt: the purchase record answered with the $50 one.
    expect(await sessions.beforeReserve(id, "pokemon_25", ANA)).toBeUndefined();
    expect(await sessions.bindPurchase(id, "p1", false, "pokemon_25")).toMatchObject({
      code: "NOT_THIS_PACK",
    });
    // A Rip reservation Ana made outside any checkout is not adopted by a replay.
    w.purchases.set("rip", purchase());
    const fresh = await openFor();
    expect(await sessions.bindPurchase(fresh.id, "rip", false, "pokemon_25")).toMatchObject({
      code: "NOT_THIS_CHECKOUT",
    });
  });

  it("replaces a Pack Ana never paid for once its hold is gone, and remembers both", async () => {
    const { id } = await openFor();
    await reserve(id, "pokemon_25", "p1");
    // Another browser of Ana's still holds p1 live: a second Pack would strand it.
    expect(await reserve(id, "pokemon_50", "p2")).toMatchObject({ code: "SESSION_HOLDS_A_PACK" });
    w.purchases.set("p1", purchase({ hold: "cancelled" }));
    expect(await reserve(id, "pokemon_50", "p3")).toBeUndefined();
    expect(await read(id)).toMatchObject({ state: "opened" });
    expect((await read(id)).pack).toBeUndefined();
    w.purchases.set("p3", purchase({ packType: "pokemon_50", payment: "paid", hold: "used" }));
    expect(await read(id)).toMatchObject({ state: "paid", pack: { code: "pokemon_50" } });
  });
});

describe("after the reveal", () => {
  it("ends sold for the USDC Collector Crypt paid Ana, and keeps the sale's slot for the swap to follow", async () => {
    const { id } = await revealed();
    w.sales.set(SALE_1, sale());
    const reply = await report(id, SALE_1);
    expect(reply).toMatchObject({
      session: { state: "sold", sale: { signature: SALE_1, amount: "31000000" }, destination: FROG },
    });
  });

  it("survives restart after a lost answer and refuses to replace an unresolved sale", async () => {
    const { id } = await revealed(null);

    await report(id, SALE_1);
    sessions = createCheckoutSessions(depsOf());
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    const second = await report(id, "4".repeat(88));
    expect(second).toMatchObject({ code: "SALE_PENDING" });
    w.sales.set(SALE_1, sale());
    sessions = createCheckoutSessions(depsOf());
    const receipt = {
      state: "sold",
      destination: null,
      wallet: ANA,
      card: delivered,
      pack: { price: "25000000", signature: "Pay1" },
      sale: { signature: SALE_1, amount: "31000000" },
    };
    expect(await read(id)).toMatchObject(receipt);
    expect(ok(await report(id, SALE_1)).session).toMatchObject(receipt);
    expect(ok(await sessions.ofWallet(ANA)).sessions).toEqual([]);
  });

  it("recovers the expiry bound after a block height outage without losing the pending signature", async () => {
    const { id } = await revealed();
    const deps = depsOf();
    sessions = createCheckoutSessions({
      ...deps,
      chain: {
        attempt: async () => "unknown",
        blockHeight: async () => {
          throw new Error("offline");
        },
      },
    });
    await report(id, SALE_1);
    sessions = createCheckoutSessions(depsOf());
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    w.attempts.set(SALE_1, "expired");
    expect((await read(id)).salePending).toBeUndefined();
    expect(w.asked.at(-1)).toEqual([SALE_1, 1151n]);
  });

  it("requires the actual USDC payer to sign and cover the full wallet gain", async () => {
    sessions = createCheckoutSessions({ ...depsOf(), buybackPayers: [CC_PAYER, BEN] });
    const { id } = await revealed();
    for (const change of [
      { [ANA]: 31_000_000n, [BEN]: -31_000_000n, [CC_PAYER]: 0n },
      { [ANA]: 31_000_000n, [CC_PAYER]: -1n, [BEN]: 0n },
    ]) {
      w.sales.set(SALE_1, sale({ usdcChange: change }));
      expect(await report(id, SALE_1)).toMatchObject({ code: "SALE_NOT_FROM_BUYBACK" });
    }
  });

  it.each(["reported", "pending"])("rechecks the paid Purchase before recording a %s sale", async (mode) => {
    const { id } = await revealed();

    const post = () => report(id, SALE_1);
    if (mode === "pending") await post();
    sessions = createCheckoutSessions({
      ...depsOf(),
      readSale: async () => {
        w.purchases.set("p1", purchase({ payment: "failed" }));
        return sale();
      },
    });
    if (mode === "reported") expect(await post()).toMatchObject({ code: "NOT_REVEALED" });
    expect((await read(id)).state).toBe("opened");
  });

  it("matches a compressed sale by the transferred leaf, never by an unrelated account", async () => {
    const { id } = await revealed();

    // Model the reverse of the captured delivery, with a buyback payment to Ana.
    const transfer = compressed.tx.transaction.message.instructions[1] as {
      accounts: string[];
      data: string;
      programId: string;
    };
    const accounts = [...transfer.accounts, CARD];
    accounts[5] = accounts[3];
    accounts[3] = ANA;
    const balance = (owner: string, amount: string) => ({ owner, mint: USDC, uiTokenAmount: { amount } });
    const tx = {
      slot: 700,
      blockTime: T0 / 1000 + 60,
      meta: {
        err: null,
        preTokenBalances: [balance(CC_PAYER, "31000000")],
        postTokenBalances: [balance(ANA, "31000000")],
      },
      transaction: {
        message: {
          header: { numRequiredSignatures: 2 },
          accountKeys: [CC_PAYER, ANA, transfer.programId, ...accounts],
          instructions: [
            { programIdIndex: 2, accounts: accounts.map((_, index) => index + 3), data: transfer.data },
          ],
        },
      },
    };
    const proof = saleFromTransaction(tx, USDC);
    if (!proof) throw new Error("Sale was unreadable");
    w.sales.set(SALE_1, proof);
    expect(await report(id, SALE_1)).toMatchObject({ code: "SALE_NOT_THIS_CARD" });
    w.purchases.set("p1", purchase({ payment: "paid", card: { ...delivered, address: compressed.card } }));
    expect(ok(await report(id, SALE_1)).session).toMatchObject({
      state: "sold",
      sale: { amount: "31000000" },
    });
  });

  it("forgets a reported sale that landed but is not this Card's sale, so Ana may keep it", async () => {
    const { id } = await revealed();
    await report(id, SALE_1);
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    w.sales.set(SALE_1, sale({ instructions: [{ program: CORE, accounts: ["OtherCard1", ANA] }] }));
    expect((await read(id)).salePending).toBeUndefined();
    expect(ok(await keep(id)).session).toMatchObject({
      state: "kept",
    });
  });

  it("forgets a sale that was signed and never landed once it can no longer land, so Ana may keep the Card", async () => {
    const { id } = await revealed();
    // Her wallet signed it and the window reported it; the send was lost.
    const reported = await report(id, SALE_1);
    expect(reported).toMatchObject({ code: "SALE_PENDING" });
    w.height = 1_100n;
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    // Its blockhash existed when the server heard of it, at height 1,000: it lands by 1,151 or never.
    expect(w.asked.at(-1)).toEqual([SALE_1, 1_151n]);
    w.attempts.set(SALE_1, "expired");
    expect((await read(id)).salePending).toBeUndefined();
    expect(ok(await keep(id)).session).toMatchObject({
      state: "kept",
    });
  });

  it("holds a reported sale the chain has landed but not yet answered for, and ends sold once it does", async () => {
    const { id } = await revealed();
    await report(id, SALE_1);
    w.attempts.set(SALE_1, "landed");
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    w.sales.set(SALE_1, sale());
    expect(await read(id)).toMatchObject({ state: "sold" });
  });

  it("ends a kept checkout sold when Ana sells the Card later, with the same checks as before she chose", async () => {
    const { id } = await revealed();

    await keep(id);
    w.sales.set(SALE_1, sale({ instructions: [{ program: CORE, accounts: ["OtherCard1", ANA] }] }));
    expect(await report(id, SALE_1)).toMatchObject({ code: "SALE_NOT_THIS_CARD" });
    expect(await read(id)).toMatchObject({ state: "kept" });
    w.sales.set(SALE_1, sale());
    expect(await report(id, SALE_1)).toMatchObject({
      session: { state: "sold", sale: { signature: SALE_1, amount: "31000000" }, destination: FROG },
    });
  });

  it("settles a later sale of a kept Card that the chain answers for only after the report", async () => {
    const { id } = await revealed();
    await keep(id);
    const reported = await report(id, SALE_1);
    expect(reported).toMatchObject({ session: { state: "kept", salePending: SALE_1 } });
    w.sales.set(SALE_1, sale());
    expect(await read(id)).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
  });

  it("leaves a kept checkout alone once its Card was sold back and pulled again in another checkout", async () => {
    const { id } = await revealed();
    await keep(id);
    const again = await openFor(FROG);
    await reserve(again.id, "pokemon_25", "p2");
    w.purchases.set(
      "p2",
      purchase({ payment: "paid", hold: "used", signature: "Pay2", card: delivered, delivered: true }),
    );
    w.sales.set(SALE_1, sale());
    const old = await report(id, SALE_1);
    expect(old).toMatchObject({ code: "SESSION_ENDED" });
    expect(await read(id)).toMatchObject({ state: "kept" });
  });

  it("keeps a USDC checkout's kept Card out of its checkout: its own Sell sells it", async () => {
    const { id } = await revealed(null);
    await keep(id);
    w.sales.set(SALE_1, sale());
    const reply = await report(id, SALE_1);
    expect(reply).toMatchObject({ code: "SESSION_ENDED" });
  });

  it("never turns a sold checkout back to kept", async () => {
    const { id } = await revealed();
    w.sales.set(SALE_1, sale());
    await report(id, SALE_1);
    expect(await keep(id)).toMatchObject({ code: "SESSION_ENDED" });
    expect(await read(id)).toMatchObject({ state: "sold" });
  });
});
describe("a Card remembers the token page it was bought through", () => {
  const originOf = async (card: string) => sessions.cardOrigin(card);
  const deliver = (id: string, over: Partial<CheckoutPurchase> = {}) =>
    w.purchases.set(
      id,
      purchase({ payment: "paid", hold: "used", signature: id, card: delivered, delivered: true, ...over }),
    );

  it("names FROG and the checkout for Ana's Card from a FROG checkout, to anyone who asks", async () => {
    const opened = await openFor(FROG);
    await reserve(opened.id, "pokemon_25", "p1");
    deliver("p1");
    const reply = await originOf(CARD);

    expect(reply).toEqual({
      origin: {
        card: CARD,
        session: opened.id,
        token: FROG,
        page: null,
        pull: { wallet: ANA, pack: "pokemon_25" },
      },
    });
  });

  it("names no token for a USDC checkout, and no checkout for a Card from Kasor's own Packs or one never delivered", async () => {
    const opened = await openFor(null);
    await reserve(opened.id, "pokemon_25", "p1");
    deliver("p1");
    expect(await originOf(CARD)).toEqual({
      origin: {
        card: CARD,
        session: opened.id,
        token: null,
        page: null,
        pull: { wallet: ANA, pack: "pokemon_25" },
      },
    });
    expect(await originOf(BEN)).toEqual({ origin: null });
    w.purchases.clear();
    w.purchases.set("plain", purchase({ card: delivered }));
    expect(await originOf(CARD)).toEqual({ origin: null });
  });

  it("follows the Card's newest Purchase: sold back and pulled again on the old home, it has no token any more", async () => {
    const opened = await openFor(FROG);
    await reserve(opened.id, "pokemon_25", "p1");
    deliver("p1");
    deliver("p2", { wallet: BEN });
    expect(await originOf(CARD)).toEqual({ origin: null });
  });

  it("names the creator's page a Card was bought through", async () => {
    const page = "b".repeat(32);
    sessions = createCheckoutSessions({
      ...depsOf(),
      published: () => ({ revision: 2, mint: FROG, packs: ["pokemon_25"] }),
      owedOwner: async () => BEN,
    });
    const body = await sessions.openPublic({
      wallet: ANA,
      page,
      source: "page",
      revision: 2,
    });
    const id = ok(body).session.id;
    await reserve(id, "pokemon_25", "p1");
    deliver("p1");
    expect(await originOf(CARD)).toEqual({
      origin: { card: CARD, session: id, token: FROG, page, pull: { wallet: ANA, pack: "pokemon_25" } },
    });
  });

  it("refuses an address that is not one", async () => {
    expect(await originOf("not-a-card")).toMatchObject({ code: "BAD_CARD" });
  });
});

describe("Ana finds her checkout again by her wallet", () => {
  it("lists the checkouts her wallet paid for and has not finished, newest first, and nothing of Ben's", async () => {
    const kept = await revealed();
    await keep(kept.id);
    const unpaid = await openFor();
    const paying = await openFor();
    await reserve(paying.id, "pokemon_25", "p2");
    w.purchases.set("p2", purchase({ payment: "paid", hold: "used", card: delivered }));
    w.now += 1000;
    const sold = await openFor(FROG);
    await reserve(sold.id, "pokemon_25", "p3");
    w.purchases.set("p3", purchase({ payment: "paid", hold: "used", card: delivered }));
    w.sales.set(SALE_1, sale({ blockTime: w.now / 1000 + 10 }));
    await report(sold.id, SALE_1);
    const bens = await openFor(FROG, BEN);
    await reserve(bens.id, "pokemon_25", "p4", { wallet: BEN });
    w.now += 1000;
    // Ana signed and closed the tab while her payment was on its way.
    const onItsWay = await openFor();
    await reserve(onItsWay.id, "pokemon_25", "p5");
    w.purchases.set("p5", purchase({ payment: "accepted", hold: "used", signature: "Pay5" }));

    const list = await sessions.ofWallet(ANA);

    // The sold one waits for its swap into FROG on a network where swaps run; on devnet it is finished.
    expect(ok(list).sessions.map((s) => s.id)).toEqual([onItsWay.id, paying.id]);
    expect(ok(list).sessions[0]).not.toHaveProperty("secret");
    // Her payment is signed and confirming: the checkout names its Pack, so no screen offers to pay again.
    expect(ok(list).sessions[0]).toMatchObject({ state: "opened", confirming: { code: "pokemon_25" } });
    expect(ok(list).sessions[1]).not.toHaveProperty("confirming");
    expect(unpaid.id).not.toBe(paying.id);
  });

  it("refuses a list without a wallet", async () => {
    expect(await sessions.ofWallet("x")).toMatchObject({ code: "BAD_WALLET" });
  });
});

describe("Ana's Cards remember the token page their Pack came from", () => {
  it("names each delivered Card's token and session, kept or USDC, and leaves out undelivered Packs and Ben's", async () => {
    const kept = await revealed();
    await keep(kept.id);
    const usdc = await openFor(null);
    await reserve(usdc.id, "pokemon_25", "plain");
    w.purchases.set(
      "plain",
      purchase({ payment: "paid", hold: "used", card: { ...delivered, address: "Plain" } }),
    );
    const paying = await openFor();
    await reserve(paying.id, "pokemon_25", "paying");
    w.purchases.set("paying", purchase({ payment: "accepted", hold: "used" }));
    const bens = await openFor(FROG, BEN);
    await reserve(bens.id, "pokemon_25", "bens", { wallet: BEN });
    w.purchases.set(
      "bens",
      purchase({ wallet: BEN, payment: "paid", card: { ...delivered, address: "Bens" } }),
    );

    const list = await sessions.cardsOf(ANA);

    const byCard = (a: unknown, b: unknown) =>
      String((a as { card: string }).card).localeCompare((b as { card: string }).card);
    expect([...ok(list).cards].sort(byCard)).toEqual([
      { card: CARD, session: kept.id, token: FROG, page: null },
      { card: "Plain", session: usdc.id, token: null, page: null },
    ]);
  });

  it("names the creator's page a Card was bought through", async () => {
    const page = "b".repeat(32);
    sessions = createCheckoutSessions({
      ...depsOf(),
      published: () => ({ revision: 2, mint: FROG, packs: ["pokemon_25"] }),
      owedOwner: async () => BEN,
    });
    const body = await sessions.openPublic({
      wallet: ANA,
      page,
      source: "page",
      revision: 2,
    });
    const id = ok(body).session.id;
    await reserve(id, "pokemon_25", "p1");
    w.purchases.set("p1", purchase({ payment: "paid", hold: "used", card: delivered }));
    expect(ok(await sessions.cardsOf(ANA)).cards).toEqual([{ card: CARD, session: id, token: FROG, page }]);
  });

  it("refuses a malformed wallet", async () => {
    expect(await sessions.cardsOf("x")).toMatchObject({ code: "BAD_WALLET" });
  });
});

describe("Ana sees her Card's worth in her token", () => {
  it("prices an amount of USDC in the token her checkout was opened for, and refuses a USDC checkout", async () => {
    const asked: [string, bigint][] = [];
    sessions = createCheckoutSessions({
      ...depsOf(),
      depositQuote: () => async (mint, usdc) => {
        asked.push([mint, usdc]);
        return {
          mint,
          symbol: "FROG",
          decimals: 6,
          amount: (usdc * 50n).toString(),
          value: "$31.00",
          verdict: "can-pay" as const,
          reason: "Worth $31.00 at CoinGecko's price.",
          attribution: ATTRIBUTION,
        };
      },
    });
    const frog = await openFor();
    const quote = await sessions.depositToken(await current(sessions, frog.id), "31000000");
    expect(quote).toHaveProperty("quote");
    expect(asked).toEqual([[FROG, 31_000_000n]]);
    const usdc = await openFor(null);
    expect(await sessions.depositToken(await current(sessions, usdc.id), "1")).toMatchObject({
      code: "NO_DEPOSIT_TOKEN",
    });
  });
});

it("a button gets only the published Packs and cannot bind after unpublishing, while a paid session can Keep", async () => {
  let live = true;
  const page = "c".repeat(32);
  sessions = createCheckoutSessions({
    ...depsOf(),
    published: (id) =>
      live && id === page ? { revision: 3, mint: FROG, packs: ["pokemon_25"], owner: BEN } : undefined,
  });
  const launch = () => sessions.openPublic({ wallet: ANA, page, source: "button", revision: 3 });
  const first = await launch();
  expect(ok(first).session).toMatchObject({ destination: FROG, source: "button", packs: ["pokemon_25"] });
  const id = String(ok(first).session.id);
  expect(await reserve(id, "pokemon_25", "a")).toBeUndefined();
  w.purchases.set("a", purchase({ payment: "paid", hold: "used", signature: "Pay", card: delivered }));
  const second = String(ok(await launch()).session.id);
  expect(await sessions.beforeReserve(second, "pokemon_25", ANA)).toBeUndefined();
  w.purchases.set("b", purchase());
  live = false;
  expect((await sessions.bindPurchase(second, "b", true, "pokemon_25"))?.code).toBe("PAGE_CHANGED");
  expect(await launch()).toMatchObject({ code: "PAGE_CHANGED" });
  expect(ok(await keep(id)).session.state).toBe("kept");
});

it("ranks only paid, delivered public token Packs reserved in the past day and shares no private receipt fields", async () => {
  await revealed();
  const other = await openFor();
  await reserve(other.id, "pokemon_25", "pending");
  w.purchases.set("pending", purchase({ payment: "paid", card: delivered }));
  w.purchases.set("p1", purchase({ payment: "paid", card: delivered, delivered: true }));
  const second = await openFor();
  await reserve(second.id, "pokemon_25", "p2");
  w.purchases.set("p2", purchase({ payment: "paid", card: delivered, delivered: true }));
  const usdc = await openFor(null);
  await reserve(usdc.id, "pokemon_25", "plain");
  w.purchases.set("plain", purchase({ payment: "paid", card: delivered, delivered: true }));
  expect({ mostOpened: await sessions.discovery() }).toEqual({ mostOpened: [{ mint: FROG, count: 2 }] });
  w.now += 86_400_001;
  expect({ mostOpened: await sessions.discovery() }).toEqual({ mostOpened: [] });
});

it("refuses a direct reservation that would bypass the mint's current selection", async () => {
  let live = false;
  sessions = createCheckoutSessions({ ...depsOf(), customized: (mint) => live && mint === FROG });
  const direct = await openFor();
  live = true;
  expect((await sessions.beforeReserve(direct.id, "pokemon_25", ANA))?.code).toBe("PAGE_CHANGED");
  expect(await sessions.openPublic({ wallet: ANA, destination: FROG })).toMatchObject({
    code: "PAGE_CHANGED",
  });
});

it("pauses new reservations during a page store outage and still permits Keep", async () => {
  const paid = await openFor();
  await reserve(paid.id, "pokemon_25", "a");
  w.purchases.set("a", purchase({ payment: "paid", hold: "used", signature: "Pay", card: delivered }));
  const pending = await openFor();
  sessions = createCheckoutSessions({ ...depsOf(), pagesUnavailable: true });
  expect(await sessions.openPublic({ wallet: ANA, destination: FROG })).toMatchObject({
    code: "CHECKOUT_OFF",
  });
  expect((await sessions.beforeReserve(pending.id, "pokemon_25", ANA))?.status).toBe(503);
  expect(ok(await keep(paid.id)).session.state).toBe("kept");
});

it("a public checkout cannot request financing or a Split even with a valid mint", async () => {
  for (const action of ["borrow", "ripAgain", "split"]) {
    expect(await sessions.openPublic({ destination: FROG, wallet: ANA, action })).toMatchObject({
      code: "BAD_REQUEST",
    });
  }
});

it("a reserved payment finishes through reset and the same receipt survives Keep", async () => {
  let live = true;
  const page = "a".repeat(32);
  sessions = createCheckoutSessions({
    ...depsOf(),
    published: () => (live ? { revision: 4, mint: FROG, packs: ["pokemon_25"] } : undefined),
    owedOwner: async () => (live ? BEN : undefined),
  });
  const body = await sessions.openPublic({
    wallet: ANA,
    page,
    source: "page",
    revision: 4,
  });
  const id = ok(body).session.id;
  expect(await reserve(id, "pokemon_25", "reserved")).toBeUndefined();
  w.purchases.set("reserved", purchase({ payment: "accepted", hold: "used", signature: "Pay" }));
  live = false;
  expect((await read(id)).state).toBe("opened");
  w.purchases.set("reserved", purchase({ payment: "paid", hold: "used", signature: "Pay", card: delivered }));
  expect(await read(id)).toMatchObject({ state: "revealed", card: delivered });
  await keep(id);
  expect(await read(id)).toMatchObject({ state: "kept", pack: { signature: "Pay" }, card: delivered });
});

it.each(["token", "usdc"])(
  "persists the %s choice through a pending sale and never reprices it",
  async (sellFor) => {
    const { id } = await revealed();
    await report(id, SALE_1, sellFor === "token");
    sessions = createCheckoutSessions({
      ...depsOf(),
      depositQuote: () => async (mint, usdc) => ({
        mint,
        amount: String(usdc * 2n),
        decimals: 6,
        symbol: "FROG",
        value: "$31",
        verdict: "can-pay",
        reason: "",
        attribution: ATTRIBUTION,
      }),
    });
    w.sales.set(SALE_1, sale());
    const settled = await read(id);
    expect(settled.sale).toEqual({ signature: SALE_1, amount: "31000000" });
    expect(settled.swap).toBeUndefined();
    expect(settled.rehearsedSwap).toEqual(
      sellFor === "token" ? { mint: FROG, amount: "62000000", decimals: 6, rehearsed: true } : undefined,
    );
    sessions = createCheckoutSessions(depsOf());
    expect(await read(id)).toEqual(settled);
  },
);

it("keeps the verified sale during an outage and stores the first later token price across restarts", async () => {
  const { id } = await revealed();
  w.sales.set(SALE_1, sale());
  sessions = createCheckoutSessions({
    ...depsOf(),
    depositQuote: () => async () => {
      throw new Error("offline");
    },
  });
  const reply = await report(id, SALE_1, true);
  expect(ok(reply).session).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
  expect(ok(reply).session.rehearsedSwap).toBeUndefined();
  expect(ok(reply).session.rehearsalPending).toBe(true);
  expect(await read(id)).toEqual(ok(reply).session);
  expect(ok(await sessions.ofWallet(ANA)).sessions).toContainEqual(ok(reply).session);
  let quotes = 0;
  sessions = createCheckoutSessions({
    ...depsOf(),
    depositQuote: () => async (mint, usdc) => ({
      mint,
      amount: String(usdc * BigInt(quotes++)),
      decimals: 6,
      symbol: "FROG",
      value: "$31",
      verdict: "can-pay" as const,
      reason: "",
      attribution: ATTRIBUTION,
    }),
  });
  expect(await read(id)).toEqual(ok(reply).session);
  expect(quotes).toBe(1);
  const resolved = await read(id);
  expect(resolved.rehearsalPending).toBeUndefined();
  expect(resolved.rehearsedSwap).toEqual({ mint: FROG, amount: "31000000", decimals: 6, rehearsed: true });
  expect(await read(id)).toEqual(resolved);
  expect(quotes).toBe(2);
  sessions = createCheckoutSessions(depsOf());
  expect(await read(id)).toEqual(resolved);
});
