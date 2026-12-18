import { expect, it, vi } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { SaleSwapUnfit } from "@/lib/saleSwap";
import { APP_BUILDS, WALLET_BUILDS } from "@/server/checkout/issueBudget";
import { createCheckoutRoutes } from "@/server/checkout/routes";
import { saleIssuer } from "@/server/checkout/saleIssue";
import { CheckoutUnread, createCheckoutSessions, isApp, type SwapRead } from "@/server/checkout/session";
import {
  CARD,
  CC_PAYER,
  current,
  delivered,
  FROG,
  KEY,
  OTHER_KEY,
  ok,
  perps,
  publicWorld,
  purchase,
  revealCard,
  SALE_1,
  SALE_USDC,
  sale,
  USDC,
  unsignedFor,
} from "./helpers/checkout";
import { newPlayer, signAs } from "./support/packs";

async function setup(token: string | undefined = FROG) {
  const { w, depsOf } = publicWorld();
  const deps = depsOf();
  const ana = await newPlayer();
  const wallet = ana.address;
  const app = { ...perps, depositToken: token || undefined };
  const registry = [app];
  deps.apps = () => registry;
  const funds = { usdc: SALE_USDC, sol: 1_000_000, life: 120 };
  let sequence = 0;
  const build = vi.fn(async (_: unknown) => ({
    transaction: Buffer.from(unsignedFor(ana, String(++sequence)), "base64"),
    minOut: 40n,
    outAmount: 41n,
    feeLamports: 5000,
    impact: 0.01,
    validUntil: w.height + 150n,
  }));
  const swaps = new Map<string, SwapRead>();
  deps.readSwap = async (sig) => swaps.get(sig);
  const send = vi.fn(async () => {});
  deps.swaps = {
    send,
    balance: async () => funds.usdc,
    issue: build,
    issueSale: async (input) => ({
      ...(await build(input)),
      sale: SALE_USDC,
      quoteExpiresAt: w.now / 1000 + funds.life,
    }),
    sol: async () => ({ balance: funds.sol, need: 900000 }),
  };
  const sessions = createCheckoutSessions(deps);
  const routes = createCheckoutRoutes(deps);
  const open = async () => ok(await sessions.openApp(app, { returnUrl: app.returnUrls[0] })).session.id;
  const paid = async (id = "", owner = wallet) => {
    id ||= await open();
    w.purchases.set(id, purchase({ wallet: owner, payment: "paid", card: delivered, delivered: true }));
    expect(await sessions.bindPurchase(id, id, true, "pokemon_25")).toBeUndefined();
    return id;
  };
  const call = async (id: string, action: string, body = {}, key?: string) => {
    const response = await routes.handle(
      new Request(`https://kasor.app/api/checkout/sessions/${id}/${action}`, {
        method: "POST",
        headers: key ? { authorization: `Bearer ${key}` } : {},
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, ...(await response.json()) };
  };
  const read = (id: string) => current(sessions, id);
  const quote = async (id: string) => sessions.sellQuote(await read(id));
  const sold = async (id: string) => {
    w.sales.set(
      SALE_1,
      sale({ signers: [wallet, CC_PAYER], usdcChange: { [wallet]: SALE_USDC, [CC_PAYER]: -SALE_USDC } }),
    );
    ok(await sessions.reportSold(await read(id), SALE_1));
  };
  const land = (sig: string, kind: "sale" | "both" | "swap") => {
    w.attempts.set(sig, "landed");
    if (kind !== "swap")
      w.sales.set(
        sig,
        sale({
          signers: [wallet],
          usdcChange: { [wallet]: kind === "both" ? 0n : SALE_USDC, [CC_PAYER]: -SALE_USDC },
        }),
      );
    if (kind !== "sale")
      swaps.set(sig, {
        failed: false,
        signers: [wallet],
        usdcChange: kind === "both" ? 0n : -SALE_USDC,
        received: 41n,
        decimals: 6,
        slot: 800n,
        blockTime: w.now / 1000 + 60,
      });
  };
  return {
    w,
    deps,
    sessions,
    ana,
    wallet,
    app,
    registry,
    funds,
    build,
    send,
    open,
    paid,
    call,
    read,
    quote,
    sold,
    land,
    swaps,
  };
}

/** Another Player of the same App: the App's share, not one wallet's, is what these sessions spend. */
const another = async () => (await newPlayer()).address;

it("uses the paid wallet and frozen token, and records the same receipt amount and App share as a reported sale", async () => {
  const t = await setup();
  const id = await t.paid();
  t.app.depositToken = undefined;
  const next = await t.open();
  ok(await t.sessions.continueInto(next, id));
  expect(await t.call(next, "sell-quote")).toMatchObject({ status: 409, code: "SESSION_ENDED" });
  const q = ok(await t.quote(id));
  expect(t.build).toHaveBeenCalledWith({ wallet: t.wallet, card: CARD, mint: FROG });
  expect(q).toMatchObject({ solNeedLamports: 900000, quote: { minOut: "40" } });
  const sent = ok(
    await t.sessions.sendSale(await t.read(id), await signAs(t.ana, q.transaction), q.approvalId),
  );
  expect(sent.code).toBe("SALE_SENT");
  expect(await t.call(id, "sold", { signature: SALE_1 })).toMatchObject({
    status: 409,
    code: "SALE_PENDING",
  });
  t.land(sent.session.salePending ?? expect.fail("missing sale"), "both");
  const other = await t.paid();
  await t.sold(other);
  for (const which of [id, other]) {
    const loaded = await t.read(which);
    if (!isApp(loaded)) expect.fail();
    expect(t.sessions.receipt(loaded)).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
    expect((await t.sessions.record()).find((r) => r.session === which)).toMatchObject({
      share: "250000",
      packFeeBps: 200,
    });
  }
});

it.each(["", "token"])("sells for USDC without recording a swap (%s)", async (token) => {
  const t = await setup(token ? FROG : "");
  const id = await t.paid();
  const q = await t.call(id, "sell-quote", { sellFor: "usdc" });
  expect(q).toMatchObject({ status: 200, quote: { minOut: "31000000" } });
  expect(t.build).toHaveBeenCalledWith({ wallet: t.wallet, card: CARD, mint: USDC });
  const sent = await t.call(id, "sell", {
    approvalId: q.approvalId,
    signedTransaction: await signAs(t.ana, q.transaction),
  });
  expect(sent.status).toBe(202);
  t.land(sent.session.salePending, "sale");
  expect((await t.read(id)).s).toMatchObject({ ended: "sold", swap: null, saleAmount: SALE_USDC });
  if (!token) return;
  const swap = ok(await t.sessions.swapQuote(await t.read(id)));
  const sentSwap = ok(
    await t.sessions.sendSwap(await t.read(id), await signAs(t.ana, swap.transaction), swap.approvalId),
  );
  const loaded = await t.read(id);
  const sig = loaded.s.pendingSwap?.signature ?? expect.fail("missing swap");
  expect(sentSwap.session).toMatchObject({ swapPending: sig });
  expect(t.sessions.read(loaded)).toMatchObject({ swapPending: sig });
  t.land(sig, "swap");
  expect((await t.read(id)).s.swap).toMatchObject({ amount: 41n, mint: FROG });
});

it("refuses to quote spent proceeds", async () => {
  const t = await setup();
  const id = await t.paid();
  ok(await t.quote(id));
  await t.sold(id);
  const issued = await t.call(id, "swap-quote");
  expect(issued.status).toBe(200);
  t.funds.usdc = 0n;
  expect(await t.call(id, "swap-quote", { approvalId: issued.approvalId })).toMatchObject({
    status: 409,
    code: "SALE_FUNDS_SHORT",
  });
});

it("shows a landed but unverified conversion after reload", async () => {
  const t = await setup();
  const id = await t.paid();
  await t.sold(id);
  const q = await t.call(id, "swap-quote");
  const sent = await t.call(id, "swap", {
    approvalId: q.approvalId,
    signedTransaction: await signAs(t.ana, q.transaction),
  });
  const sig = sent.session.swapPending;
  t.land(sig, "swap");
  (t.swaps.get(sig) ?? expect.fail()).received = 1n;
  expect(t.sessions.read(await t.read(id))).toMatchObject({ swapUnverified: true });
});

it("refuses an unpaid session, another App's key, a different signer and a changed context", async () => {
  const t = await setup();
  const id = await t.open();
  expect(await t.call(id, "sell-quote")).toMatchObject({ status: 409, code: "NOT_PAID" });
  await t.paid(id);
  expect(await t.call(id, "sell-quote", {}, OTHER_KEY)).toMatchObject({ status: 401, code: "WRONG_KEY" });
  const q = await t.call(id, "sell-quote");
  const ben = await newPlayer();
  expect(await t.call(id, "sell", { signedTransaction: await signAs(ben, unsignedFor(ben)) })).toMatchObject({
    status: 400,
    code: "NOT_SIGNED",
  });
  expect((await t.call(id, "sell-quote", { approvalId: q.approvalId })).transaction).toBe(q.transaction);
  (t.w.purchases.get(id) ?? expect.fail()).wallet = ben.address;
  expect(
    await t.call(id, "sell", {
      approvalId: q.approvalId,
      signedTransaction: await signAs(t.ana, q.transaction),
    }),
  ).toMatchObject({
    status: 409,
    code: "CONTEXT_CHANGED",
  });
  expect(t.send).not.toHaveBeenCalled();
  expect(t.deps.store.get(id)?.issuedSwap).toBeNull();
  expect((await t.call(id, "sell-quote")).transaction).not.toBe(q.transaction);
});

it("refuses new business but reconciles a sent sale after deregistration", async () => {
  const t = await setup();
  const id = await t.paid();
  const q = ok(await t.quote(id));
  const sent = ok(
    await t.sessions.sendSale(await t.read(id), await signAs(t.ana, q.transaction), q.approvalId),
  );
  t.registry.length = 0;
  expect(await t.call(id, "sell-quote")).toMatchObject({ status: 403, code: "APP_REVOKED" });
  t.land(sent.session.salePending ?? expect.fail("missing sale"), "both");
  expect(await t.sessions.refresh(id)).toBeUndefined();
  expect(t.deps.store.get(id)?.ended).toBe("sold");
});

it.each(["public", "app"])(
  "protects live %s issues across concurrent asks and restart and checks SOL",
  async (kind) => {
    const t = await setup();
    const id =
      kind === "app" ? await t.paid() : (await revealCard(t.sessions, t.w.purchases, t.wallet, FROG)).id;
    t.funds.sol = 899999;
    expect(await t.quote(id)).toMatchObject({ status: 409, code: "NOT_ENOUGH_SOL", solNeedLamports: 900000 });
    if (kind === "app")
      expect(await t.call(id, "sell-quote")).toMatchObject({
        status: 409,
        code: "NOT_ENOUGH_SOL",
        solNeedLamports: 900000,
      });
    if (kind === "app") t.w.now += 20_000;
    t.funds.sol = 900000;
    const before = t.build.mock.calls.length;
    const [a, b] = await Promise.all([t.quote(id), t.quote(id)]);
    const q = ok(a);
    if (kind === "public") expect(b).toMatchObject({ code: "APPROVAL_PENDING" });
    else expect(ok(b).transaction).toBe(q.transaction);
    t.w.now += 10000;
    const restarted = createCheckoutSessions(t.deps);
    expect(
      ok(
        await restarted.sellQuote(
          await current(restarted, id),
          false,
          kind === "public" ? q.approvalId : ok(b).approvalId,
        ),
      ),
    ).toMatchObject({
      transaction: q.transaction,
      quote: { validForSecs: 50 },
    });
    expect(t.build.mock.calls.length).toBe(before + 1);
  },
);

it.each(["height", "minute", "buyback"])("invalidates after expiry by %s", async (reason) => {
  const t = await setup();
  const id = await t.paid();
  if (reason === "buyback") t.funds.life = 10;
  const q = ok(await t.quote(id));
  if (reason === "height") t.w.height += 151n;
  else t.w.now += reason === "minute" ? 60000 : 10000;
  expect(
    await t.sessions.sendSale(await t.read(id), await signAs(t.ana, q.transaction), q.approvalId),
  ).toMatchObject({
    code: "APPROVAL_EXPIRED",
  });
  expect(t.deps.store.get(id)?.issuedSwap).toBeNull();
  expect(ok(await t.quote(id)).transaction).not.toBe(q.transaction);
});

it("charges only upstream builds across the App's sessions, including failed builds", async () => {
  const t = await setup();
  const id = await t.paid();
  const first = await t.call(id, "sell-quote");
  expect(first.status).toBe(200);
  t.funds.sol = 0;
  for (let i = 1; i < APP_BUILDS; i++)
    expect((await t.call(await t.paid("", await another()), "sell-quote")).code).toBe("NOT_ENOUGH_SOL");
  t.funds.sol = 900000;
  expect((await t.call(id, "sell-quote", { approvalId: first.approvalId })).transaction).toBe(
    first.transaction,
  );
  const last = await t.paid("", await another());
  expect(await t.call(last, "sell-quote")).toMatchObject({ status: 429, code: "APP_ISSUE_LIMIT" });
  expect(t.build).toHaveBeenCalledTimes(APP_BUILDS);
  t.w.now += 60000;
  expect((await t.call(last, "sell-quote")).status).toBe(200);
});

it("issues only for the current paid Purchase even when the first payment arrives late", async () => {
  const t = await setup();
  const id = await t.open();
  const older = purchase({ wallet: (await newPlayer()).address, payment: "expired" });
  t.w.purchases.set("earlier", older);
  expect(await t.sessions.bindPurchase(id, "earlier", true, "pokemon_25")).toBeUndefined();
  await t.paid(id);
  t.w.purchases.set("earlier", { ...older, payment: "paid", card: { ...delivered, address: FROG } });
  ok(await t.quote(id));
  expect(t.build).toHaveBeenCalledWith({ wallet: t.wallet, card: CARD, mint: FROG });
});

it("keeps the same live swap through a transient read failure but discards it when SOL runs short", async () => {
  const t = await setup();
  const id = await t.paid();
  await t.sold(id);
  const quote = async () => t.call(id, "swap-quote");
  const q = await quote();
  const signedTransaction = await signAs(t.ana, q.transaction);
  const chain = t.deps.chain ?? expect.fail();
  const height = chain.blockHeight;
  chain.blockHeight = async () => {
    throw Error("offline");
  };
  expect(await t.call(id, "swap", { approvalId: q.approvalId, signedTransaction })).toMatchObject({
    status: 503,
    code: "CHAIN_UNREACHABLE",
  });
  chain.blockHeight = height;
  expect((await t.call(id, "swap-quote", { approvalId: q.approvalId })).transaction).toBe(q.transaction);
  t.funds.sol = 1;
  expect(await t.call(id, "swap", { approvalId: q.approvalId, signedTransaction })).toMatchObject({
    status: 409,
    code: "NOT_ENOUGH_SOL",
    solNeedLamports: 900000,
  });
  t.funds.sol = 900000;
  expect((await quote()).transaction).not.toBe(q.transaction);
});

it("protects the last valid block and replaces the issue after it expires", async () => {
  const t = await setup();
  const id = await t.paid();
  const q = ok(await t.quote(id));
  t.w.height = BigInt(q.quote.validUntil);
  expect(ok(await t.quote(id)).transaction).not.toBe(q.transaction);
  t.w.height++;
  const fresh = ok(await t.quote(id));
  expect(fresh.transaction).not.toBe(q.transaction);
  expect(fresh.quote.validForSecs).toBeGreaterThanOrEqual(20);
  t.w.height++;
  expect(ok(await t.sessions.sellQuote(await t.read(id), false, fresh.approvalId)).transaction).toBe(
    fresh.transaction,
  );
});

it("refuses changed sale terms after approval even when the wallet stays the same", async () => {
  const t = await setup();
  const id = await t.paid();
  const q = ok(await t.quote(id));
  const p = t.w.purchases.get(id) ?? expect.fail();
  t.w.purchases.set(id, { ...p, card: { ...delivered, address: FROG } });
  expect(
    await t.call(id, "sell", {
      approvalId: q.approvalId,
      signedTransaction: await signAs(t.ana, q.transaction),
    }),
  ).toMatchObject({
    status: 409,
    code: "CONTEXT_CHANGED",
  });
  expect(t.deps.store.get(id)?.issuedSwap).toBeNull();
});

it("a revoked App receives no fresh issue for a paid checkout", async () => {
  const t = await setup();
  const id = await t.paid();
  t.registry.length = 0;
  expect(await t.call(id, "sell-quote")).toMatchObject({ status: 403, code: "APP_REVOKED" });
  expect(t.build).not.toHaveBeenCalled();
});

it("rejects another session's signed message without invalidating the intended one", async () => {
  const t = await setup();
  const first = await t.paid();
  const next = await t.paid();
  const q = ok(await t.quote(first));
  const other = ok(await t.quote(next));
  const signedTransaction = await signAs(t.ana, q.transaction);
  expect(await t.call(next, "sell", { signedTransaction })).toMatchObject({
    status: 400,
    code: "SALE_NOT_ISSUED",
  });
  expect(ok(await t.sessions.sellQuote(await t.read(next), false, other.approvalId)).transaction).toBe(
    other.transaction,
  );
  expect(await t.call(first, "sell", { approvalId: q.approvalId, signedTransaction })).toMatchObject({
    status: 202,
    code: "SALE_SENT",
  });
});

it("reports the actual sale destination on repeat and accepts no token choice from the request", async () => {
  const t = await setup();
  const id = await t.paid();
  const q = await t.call(id, "sell-quote", { mint: USDC, wallet: CARD });
  expect(q).toMatchObject({ status: 200, sellFor: "token" });
  expect(t.build).toHaveBeenCalledWith({ wallet: t.wallet, card: CARD, mint: FROG });
  t.w.now += 30000;
  await t.call(id, "cancel-approval", { approvalId: q.approvalId });
  const cash = await t.call(id, "sell-quote", { sellFor: "usdc" });
  expect(cash.sellFor).toBe("usdc");
  expect(cash.transaction).not.toBe(q.transaction);
  expect((await t.call(id, "sell-quote", { sellFor: "usdc", approvalId: cash.approvalId })).transaction).toBe(
    cash.transaction,
  );
  // The first build leaves the rolling minute while the cash offer is still live.
  t.w.now += 30000;
  await t.call(id, "cancel-approval", { approvalId: cash.approvalId });
  const token = await t.call(id, "sell-quote");
  expect(token.sellFor).toBe("token");
  expect(token.transaction).not.toBe(cash.transaction);
  expect(t.build).toHaveBeenCalledTimes(3);
  expect(
    await t.call(id, "sell", { signedTransaction: await signAs(t.ana, cash.transaction) }),
  ).toMatchObject({ status: 400, code: "SALE_NOT_ISSUED" });
});

it("does not offer a token conversion on a sale-only network", async () => {
  const t = await setup();
  const swaps = t.deps.swaps ?? expect.fail();
  swaps.saleOnly = true;
  const id = await t.paid();
  expect(await t.call(id, "sell-quote")).toMatchObject({ status: 200, sellFor: "usdc" });
  const { id: pub } = await revealCard(t.sessions, t.w.purchases, t.wallet, FROG);
  expect(await t.quote(pub)).toMatchObject({ code: "SALE_SWAP_UNFIT" });
  await t.sold(pub);
  expect(await t.sessions.swapQuote(await t.read(pub))).toMatchObject({ code: "SWAPS_OFF" });
});

it.each(["NO_SWAP", "SALE_SWAP_UNFIT", "NOT_ENOUGH_SOL"])(
  "Mallory's repeated %s cannot spend Ana's App budget",
  async (code) => {
    const t = await setup();
    const mallory = await t.paid();
    const ana = await t.paid();
    const swaps = t.deps.swaps ?? expect.fail();
    const original = swaps.issueSale ?? expect.fail();
    const wallet = (await newPlayer()).address;
    const paid = t.w.purchases.get(mallory) ?? expect.fail();
    t.w.purchases.set(mallory, { ...paid, wallet });
    const build = vi.fn(async (input: Parameters<typeof original>[0]) => {
      if (input.wallet === wallet && code === "NO_SWAP") throw Error("unavailable");
      if (input.wallet === wallet && code === "SALE_SWAP_UNFIT") throw new SaleSwapUnfit();
      return original(input);
    });
    swaps.issueSale = build;
    if (code === "NOT_ENOUGH_SOL") t.funds.sol = 0;
    const ask = () => t.call(mallory, "sell-quote");
    const first = await ask();
    expect(first.code).toBe(code);
    t.w.now += 19999;
    for (let i = 0; i < 21; i++) expect(await ask()).toEqual(first);
    expect(build).toHaveBeenCalledTimes(1);
    t.w.now++;
    expect(await ask()).toEqual(first);
    expect(build).toHaveBeenCalledTimes(2);
    t.funds.sol = 900000;
    expect((await t.call(ana, "sell-quote")).status).toBe(200);
  },
);

it("charges choice changes against the wallet limit before the App limit", async () => {
  const t = await setup();
  const id = await t.paid();
  for (const sellFor of ["token", "usdc"]) {
    const q = await t.call(id, "sell-quote", { sellFor });
    expect(q.sellFor).toBe(sellFor);
    expect((await t.call(id, "sell-quote", { sellFor, approvalId: q.approvalId })).transaction).toBe(
      q.transaction,
    );
    await t.call(id, "cancel-approval", { approvalId: q.approvalId });
  }
  for (let i = 0; i < 20; i++)
    expect(await t.call(id, "sell-quote")).toMatchObject({ status: 429, code: "WALLET_ISSUE_LIMIT" });
  expect((await t.call(id, "sell-quote", { sellFor: "usdc" })).status).toBe(429);
  for (let i = WALLET_BUILDS; i < APP_BUILDS; i++)
    expect((await t.call(await t.paid("", await another()), "sell-quote")).status).toBe(200);
  expect(await t.call(await t.paid("", await another()), "sell-quote")).toMatchObject({
    status: 429,
    code: "APP_ISSUE_LIMIT",
  });
  expect(t.build).toHaveBeenCalledTimes(APP_BUILDS);
  t.w.now += 60000;
  expect((await t.call(id, "sell-quote")).status).toBe(200);
});

it("checks known standards and conversion availability before requesting provider work", async () => {
  const t = await setup("");
  const id = await t.paid();
  const p = t.w.purchases.get(id) ?? expect.fail();
  t.w.purchases.set(id, { ...p, cardStandard: "pnft" });
  expect(await t.call(id, "sell-quote")).toMatchObject({ status: 409, code: "SALE_SWAP_UNFIT" });
  await t.sold(id);
  expect(await t.call(id, "swap-quote")).toMatchObject({ status: 409, code: "NO_DEPOSIT_TOKEN" });
  const other = await setup();
  const token = await other.paid();
  await other.sold(token);
  const swaps = other.deps.swaps ?? expect.fail();
  swaps.saleOnly = true;
  const balance = vi.spyOn(swaps, "balance");
  expect(await other.call(token, "swap-quote")).toMatchObject({ status: 409, code: "SWAPS_OFF" });
  expect(balance).not.toHaveBeenCalled();
  expect(t.build).not.toHaveBeenCalled();
  expect(other.build).not.toHaveBeenCalled();
});

it.each(["height", "minute", "buyback"])(
  "reuses at 20 seconds but rebuilds below 20 by %s",
  async (clock) => {
    const t = await setup();
    const id = await t.paid();
    if (clock === "buyback") t.funds.life = 30;
    const first = ok(await t.quote(id));
    // An App can reuse unexpired bytes, including an issue written before approval IDs.
    const unclaimed = () => {
      const row = t.deps.store.get(id) ?? expect.fail();
      const issue = row.issuedSwap ?? expect.fail();
      expect(
        t.deps.store.issueSaleSwap(
          row,
          { ...issue, sale: issue.sale ?? expect.fail(), approval: undefined },
          t.w.now,
        ),
      ).toBe(true);
    };
    unclaimed();
    if (clock === "height") t.w.height += 100n;
    else t.w.now += clock === "minute" ? 40000 : 10000;
    expect(ok(await t.quote(id))).toMatchObject({
      transaction: first.transaction,
      quote: { validForSecs: 20 },
    });
    if (clock === "height") t.w.height++;
    else t.w.now++;
    const fresh = ok(await t.quote(id));
    expect(fresh.transaction).not.toBe(first.transaction);
    expect(fresh.quote.validForSecs).toBeGreaterThanOrEqual(20);
  },
);

it("gives a devnet App identical complete receipts and claim timing for reported and issued sales", async () => {
  const t = await setup();
  const swaps = t.deps.swaps ?? expect.fail();
  swaps.saleOnly = true;
  const issued = await t.paid();
  const reported = await t.paid();
  const q = ok(await t.quote(issued));
  const send = ok(
    await t.sessions.sendSale(await t.read(issued), await signAs(t.ana, q.transaction), q.approvalId),
  );
  const sig = send.session.salePending ?? expect.fail();
  t.land(sig, "sale");
  await t.sold(reported);
  const appSession = async (id: string) => {
    const loaded = await t.read(id);
    if (!isApp(loaded)) expect.fail();
    return loaded;
  };
  const pair = async () => {
    const a = t.sessions.receipt(await appSession(issued));
    const b = t.sessions.receipt(await appSession(reported));
    expect(a).toStrictEqual({ ...b, id: issued, sale: { ...b.sale, signature: sig } });
    return a;
  };
  expect(await pair()).toMatchObject({ rehearsalPending: true });
  for (const id of [issued, reported])
    expect(await t.sessions.claim(await appSession(id))).toMatchObject({ code: "SWAP_PENDING" });
  t.deps.depositQuote = () => async (mint) => ({
    mint,
    symbol: "FROG",
    decimals: 6,
    amount: "41000000",
    value: "$31",
    verdict: "can-pay",
    reason: "priced",
    attribution: ATTRIBUTION,
  });
  const deposit = { mint: FROG, amount: "41000000", decimals: 6 };
  expect(await pair()).toMatchObject({ deposit, rehearsedSwap: { ...deposit, rehearsed: true }, swap: null });
  for (const id of [issued, reported]) ok(await t.sessions.claim(await appSession(id)));
  expect(await pair()).toMatchObject({ claimedAt: t.w.now });
});

it("serializes competing App choices and accepts only the latest approval", async () => {
  const t = await setup();
  const id = await t.paid();
  const first = ok(await t.quote(id));
  const swaps = t.deps.swaps ?? expect.fail();
  const original = swaps.issueSale ?? expect.fail();
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let start = () => {};
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  swaps.issueSale = async (input) => {
    start();
    await wait;
    return original(input);
  };
  t.w.now += 60000;
  const cash = t.sessions.sellQuote(await t.read(id), true);
  await started;
  const token = t.quote(id);
  await new Promise<void>((resolve) => setImmediate(resolve));
  release();
  const latest = ok(await token);
  const replaced = ok(await cash);
  expect(
    await t.sessions.sendSale(
      await t.read(id),
      await signAs(t.ana, replaced.transaction),
      replaced.approvalId,
    ),
  ).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect(
    await t.sessions.sendSale(await t.read(id), await signAs(t.ana, latest.transaction), latest.approvalId),
  ).toMatchObject({ code: "SALE_SENT" });
  expect(latest.transaction).not.toBe(first.transaction);
  expect(t.deps.store.get(id)?.issuedSwap?.offer?.transaction).toBe(latest.transaction);
});

it("checks SOL again before another build and quotes immediately after a top-up", async () => {
  const t = await setup();
  const id = await t.paid();
  t.funds.sol = 0;
  expect(await t.quote(id)).toMatchObject({ code: "NOT_ENOUGH_SOL" });
  t.w.now += 1000;
  expect(await t.quote(id)).toMatchObject({ code: "NOT_ENOUGH_SOL" });
  expect(t.build).toHaveBeenCalledTimes(1);
  t.funds.sol = 900000;
  expect(ok(await t.quote(id)).transaction).toBeTruthy();
});

it("retries an unavailable SOL read without waiting", async () => {
  const t = await setup();
  const id = await t.paid();
  vi.spyOn(t.deps.swaps ?? expect.fail(), "sol").mockRejectedValueOnce(Error("offline"));
  expect(await t.quote(id)).toMatchObject({ code: "BALANCE_UNAVAILABLE" });
  expect(ok(await t.quote(id)).transaction).toBeTruthy();
});

it("retries an expired quote without waiting", async () => {
  const t = await setup();
  const id = await t.paid();
  t.funds.life = 0;
  expect(await t.quote(id)).toMatchObject({ code: "SWAP_EXPIRED" });
  t.funds.life = 120;
  expect(ok(await t.quote(id)).transaction).toBeTruthy();
});

it("matches /sold and claim for an explicit USDC sale with a devnet App deposit token", async () => {
  const t = await setup();
  const issued = await t.paid();
  const reported = await t.paid();
  const choice = { sellFor: "usdc" };
  const q = await t.call(issued, "sell-quote", choice);
  const sent = await t.call(issued, "sell", {
    approvalId: q.approvalId,
    signedTransaction: await signAs(t.ana, q.transaction),
  });
  const sig = sent.session.salePending;
  t.land(sig, "sale");
  t.w.sales.set(
    SALE_1,
    sale({ signers: [t.wallet, CC_PAYER], usdcChange: { [t.wallet]: SALE_USDC, [CC_PAYER]: -SALE_USDC } }),
  );
  expect((await t.call(reported, "sold", { ...choice, signature: SALE_1 })).status).toBe(200);
  const receipt = async (id: string) => {
    const found = await t.read(id);
    if (!isApp(found)) expect.fail();
    return t.sessions.receipt(found);
  };
  const base = await receipt(reported);
  expect(base).toMatchObject({ rehearsalPending: true, swap: null });
  expect(await receipt(issued)).toStrictEqual({
    ...base,
    id: issued,
    sale: { ...base.sale, signature: sig },
  });
  for (const id of [issued, reported])
    expect(await t.call(id, "claim", {}, KEY)).toMatchObject({ status: 409, code: "SWAP_PENDING" });
});

it("charges concurrent asks once and gives only one press the retried build", async () => {
  const t = await setup();
  const id = await t.paid();
  const ask = (usdc: boolean) => t.call(id, "sell-quote", { sellFor: usdc ? "usdc" : "token" });
  expect((await ask(false)).status).toBe(200);
  t.w.height += 151n;
  const swaps = t.deps.swaps ?? expect.fail();
  const issue = swaps.issueSale ?? expect.fail();
  vi.spyOn(swaps, "issueSale").mockImplementationOnce(async (input) => {
    const result = await issue(input);
    expect(t.deps.store.discardIssue(t.deps.store.get(id) ?? expect.fail())).toBe(true);
    return result;
  });
  const [a, b] = await Promise.all([ask(true), ask(true)]);
  expect(a.status).toBe(200);
  expect(b.transaction).toBe(a.transaction);
  await t.call(id, "cancel-approval", { approvalId: b.approvalId });
  expect(t.build).toHaveBeenCalledTimes(3);
  expect(await ask(false)).toMatchObject({ status: 429, code: "WALLET_ISSUE_LIMIT" });
  t.w.now += 60000;
  for (const cash of [false, true]) {
    const q = await ask(cash);
    expect(q.status).toBe(200);
    await t.call(id, "cancel-approval", { approvalId: q.approvalId });
  }
  expect(await ask(false)).toMatchObject({ status: 429, code: "WALLET_ISSUE_LIMIT" });
  expect(t.build).toHaveBeenCalledTimes(5);
});

it("rechecks the fee payer before repeating a sale that failed simulation", async () => {
  const t = await setup();
  const id = await t.paid();
  const swaps = t.deps.swaps ?? expect.fail();
  swaps.issueSale = saleIssuer({
    network: "devnet",
    sol: swaps.sol,
    rpc: async <T>(method: string) =>
      ({
        value: method === "getFeeForMessage" ? 5000 : { err: t.funds.sol ? null : "InsufficientFundsForFee" },
      }) as T,
    buybackQuote: async () => expect.fail(),
    build: async (input) => {
      const built = await t.build(input);
      return {
        ...built,
        bytes: built.transaction,
        lastValidBlockHeight: built.validUntil,
        sale: SALE_USDC,
        quoteExpiresAt: t.w.now / 1000 + 120,
      };
    },
  });
  t.funds.sol = 0;
  for (let i = 0; i < 5; i++) expect(await t.quote(id)).toMatchObject({ code: "NOT_ENOUGH_SOL" });
  expect(t.build).toHaveBeenCalledTimes(1);
  t.funds.sol = 900000;
  expect(ok(await t.quote(id)).transaction).toBeTruthy();
  expect(t.build).toHaveBeenCalledTimes(2);
});

it("logs a live swap replacement once, after writing it", async () => {
  const t = await setup();
  const id = await t.paid();
  await t.sold(id);
  const q = await t.call(id, "swap-quote");
  t.w.now += 41_000;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const row = t.deps.store.get(id) ?? expect.fail();
    const issue = row.issuedSwap ?? expect.fail();
    expect(t.deps.store.issueSwap(row, { ...issue, approval: undefined }, t.w.now)).toBe(true);
    const next = await t.call(id, "swap-quote");
    expect(next.status).toBe(200);
    expect(next.transaction).not.toBe(q.transaction);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0])).toEqual({
      level: "warn",
      msg: "checkout-issue-replaced",
      session: id,
      kind: "swap",
      ageMs: 41_000,
      pending: false,
    });
  } finally {
    warn.mockRestore();
  }
});

it.each(["sol", "context", "expiry", "failed attempt"] as const)(
  "an unchanged sale is no longer issued after a previous discard for %s",
  async (why) => {
    const t = await setup();
    const id = await t.paid();
    const q = await t.call(id, "sell-quote");
    const signedTransaction = await signAs(t.ana, q.transaction);
    const submit = () => t.call(id, "sell", { approvalId: q.approvalId, signedTransaction });
    if (why === "sol") {
      t.funds.sol = 0;
      expect((await submit()).code).toBe("NOT_ENOUGH_SOL");
      t.funds.sol = 1_000_000;
    } else if (why === "context") {
      const purchase = t.w.purchases.get(id) ?? expect.fail();
      t.w.purchases.set(id, { ...purchase, card: { ...delivered, address: FROG } });
      expect((await t.call(id, "sell-quote")).code).toBe("CONTEXT_CHANGED");
      t.w.purchases.set(id, purchase);
    } else if (why === "expiry") {
      t.w.now += 60_000;
      expect((await submit()).code).toBe("APPROVAL_EXPIRED");
    } else {
      const sent = await submit();
      expect(sent.code).toBe("SALE_SENT");
      t.w.attempts.set(sent.session.salePending, "refused");
      await t.read(id);
    }
    expect(t.deps.store.get(id)?.issuedSwap).toBeNull();
    expect(await submit()).toMatchObject({ status: 409, code: "APPROVAL_EXPIRED" });
  },
);

it("does not let a cancelled press submit or cancel its replacement", async () => {
  const t = await setup();
  const id = await t.paid();
  const first = await t.call(id, "sell-quote");
  const old = { approvalId: first.approvalId };
  await t.call(id, "cancel-approval", old);
  const next = await t.call(id, "sell-quote");
  expect(next.transaction).not.toBe(first.transaction);
  await t.call(id, "cancel-approval", old);
  expect(
    await t.call(id, "sell", { ...old, signedTransaction: await signAs(t.ana, first.transaction) }),
  ).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect(
    await t.call(id, "sell", {
      approvalId: next.approvalId,
      signedTransaction: await signAs(t.ana, next.transaction),
    }),
  ).toMatchObject({ code: "SALE_SENT" });
  expect(t.send).toHaveBeenCalledTimes(1);
});

it("expires an unanswered sale before a new press without replacing a live approval", async () => {
  const t = await setup();
  const id = await t.paid();
  const first = await t.call(id, "sell-quote");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    t.w.now += 60_000;
    const next = await t.call(id, "sell-quote");
    expect(next.status).toBe(200);
    expect(next.approvalId).not.toBe(first.approvalId);
    expect(next.transaction).not.toBe(first.transaction);
    expect(warn).not.toHaveBeenCalled();
    expect(
      await t.call(id, "sell", {
        approvalId: first.approvalId,
        signedTransaction: await signAs(t.ana, first.transaction),
      }),
    ).toMatchObject({ code: "APPROVAL_EXPIRED" });
    expect(JSON.parse(warn.mock.calls[0][0])).toMatchObject({
      msg: "checkout-message-mismatch",
      session: id,
    });
    expect(
      await t.call(id, "sell", {
        approvalId: next.approvalId,
        signedTransaction: await signAs(t.ana, next.transaction),
      }),
    ).toMatchObject({ code: "SALE_SENT" });
  } finally {
    warn.mockRestore();
  }
});

it("an App quote cannot reserve the Card against another choice or Keep", async () => {
  const t = await setup();
  const id = await t.paid();
  const a = await t.call(id, "sell-quote");
  const b = await t.call(id, "sell-quote", { sellFor: "usdc" });
  expect(b.status).toBe(200);
  expect(
    await t.call(id, "sell", {
      approvalId: a.approvalId,
      signedTransaction: await signAs(t.ana, a.transaction),
    }),
  ).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect((await t.call(id, "keep")).status).toBe(200);
});
it("resends exactly the recorded bytes once on the first read after a crash before broadcast", async () => {
  const t = await setup();
  const id = await t.paid();
  const q = await t.call(id, "sell-quote");
  const signedTransaction = await signAs(t.ana, q.transaction);
  t.send.mockImplementationOnce(() => {
    throw Error("crash before broadcast");
  });
  await expect(t.sessions.sendSale(await t.read(id), signedTransaction, q.approvalId)).rejects.toThrow(
    "crash before broadcast",
  );
  expect(t.deps.store.get(id)?.pendingSwap?.bytes).toBe(signedTransaction);
  t.send.mockClear();
  await current(createCheckoutSessions(t.deps), id);
  expect(t.send).toHaveBeenCalledTimes(1);
  expect(t.send).toHaveBeenCalledWith(Buffer.from(signedTransaction, "base64"));
});

it.each([true, false])(
  "holds a pending swap but claims an unresolved swap (rehearsal %s)",
  async (rehearsal) => {
    const t = await setup();
    const id = await t.paid();
    await t.sold(id);
    if (!rehearsal) t.deps.store.resolveRehearsal((await t.read(id)).s, undefined, t.w.now);
    const q = await t.call(id, "swap-quote");
    const sent = await t.call(id, "swap", {
      approvalId: q.approvalId,
      signedTransaction: await signAs(t.ana, q.transaction),
    });
    const sig = sent.session.swapPending;
    expect(await t.call(id, "claim", {}, KEY)).toMatchObject({ status: 409, code: "SWAP_PENDING" });
    expect(t.deps.store.get(id)).toMatchObject({ claimedAt: null });
    t.land(sig, "swap");
    (t.swaps.get(sig) ?? expect.fail()).received = 1n;
    const claim = await t.call(id, "claim", {}, KEY);
    expect(claim).toMatchObject({
      status: 200,
      receipt: { state: "sold", swapUnverified: true, swap: null },
    });
    expect(claim.receipt.deposit).toBeUndefined();
    expect(claim.receipt.rehearsalPending).toBeUndefined();
    expect(await t.call(id, "claim", {}, KEY)).toMatchObject({
      code: "ALREADY_CLAIMED",
      receipt: { swapUnverified: true },
    });
  },
);

it("defers the devnet rehearsal during a real pending or unverified swap", async () => {
  const t = await setup();
  const id = await t.paid();
  await t.sold(id);
  const q = await t.call(id, "swap-quote");
  const sent = await t.call(id, "swap", {
    approvalId: q.approvalId,
    signedTransaction: await signAs(t.ana, q.transaction),
  });
  const sig = sent.session.swapPending;
  t.deps.depositQuote = vi.fn(() => undefined);
  await t.read(id);
  t.land(sig, "swap");
  (t.swaps.get(sig) ?? expect.fail()).received = 1n;
  expect((await t.read(id)).s.unverifiedSwap).toBeTruthy();
  expect(t.deps.depositQuote).not.toHaveBeenCalled();
});

it("accepts Ana's genuine App sale after Ben reports a never-landed signature with only her session id", async () => {
  const t = await setup();
  const id = await t.paid();
  const ben = "6".repeat(88);
  expect(await t.call(id, "sold", { signature: ben })).toMatchObject({ status: 202 });
  expect(t.deps.store.get(id)?.pendingSale?.signature).toBe(ben);
  t.w.sales.set(
    SALE_1,
    sale({ signers: [t.wallet, CC_PAYER], usdcChange: { [t.wallet]: SALE_USDC, [CC_PAYER]: -SALE_USDC } }),
  );
  expect(await t.call(id, "sold", { signature: SALE_1 })).toMatchObject({
    status: 200,
    session: { state: "sold", sale: { signature: SALE_1 } },
  });
  expect(t.deps.store.get(id)).toMatchObject({ pendingSale: null, saleSignature: SALE_1 });
});

it.each(["cancel", "context"])("leaves the App issue alone during a reported sale (%s)", async (action) => {
  const t = await setup();
  const id = await t.paid();
  const { approvalId } = ok(await t.quote(id));
  expect(await t.call(id, "sold", { signature: SALE_1 })).toMatchObject({ status: 202 });
  if (action === "cancel") await t.call(id, "cancel-approval", { approvalId });
  else {
    t.w.purchases.set(
      id,
      purchase({ wallet: await another(), payment: "paid", card: delivered, delivered: true }),
    );
    await t.quote(id);
  }
  expect(t.deps.store.get(id)?.issuedSwap?.approval?.id).toBe(approvalId);
});

it.each(["reserve", "bind", "continue"])(
  "protects the pending sale if the purchase disappears before %s",
  async (action) => {
    const t = await setup();
    const id = await t.paid();
    expect(await t.call(id, "sold", { signature: SALE_1 })).toMatchObject({ status: 202 });
    t.w.purchases.delete(id);
    t.w.purchases.set("new", purchase({ wallet: t.wallet }));
    const result =
      action === "reserve"
        ? await t.sessions.beforeReserve(id, "pokemon_25", t.wallet)
        : action === "bind"
          ? await t.sessions.bindPurchase(id, "new", true, "pokemon_25")
          : await t.sessions.continueInto(id, await t.paid()).catch((error) => error);
    // A purchase that cannot be read is not known: the session is refused before its pending sale is even looked at.
    if (action === "continue") expect(result).toBeInstanceOf(CheckoutUnread);
    else expect(result).toMatchObject({ code: action === "bind" ? "SALE_PENDING" : "PURCHASE_UNREAD" });
    expect(t.deps.store.get(id)).toMatchObject({ purchaseId: id, ended: null });
  },
);
