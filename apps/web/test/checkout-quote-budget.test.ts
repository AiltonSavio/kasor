import type { KeyPairSigner } from "@solana/kit";
import { expect, it, vi } from "vitest";
import { tokenCheckoutApi } from "@/lib/checkout/api";
import { SwapRefused } from "@/lib/tokenSwap";
import { limitSentence } from "@/lib/waitWords";
import {
  APP_BUILDS,
  BUILDS_PER_MINUTE,
  issueBudget,
  KEPT_FOR_FINISHING,
  SESSION_BUILDS,
  WALLET_BUILDS,
} from "@/server/checkout/issueBudget";
import { createCheckoutRoutes } from "@/server/checkout/routes";
import type { SwapRead } from "@/server/checkout/session";
import {
  CARD,
  CC_PAYER,
  CORE,
  FROG,
  publicWorld,
  purchase,
  SALE_USDC,
  sale,
  unsignedFor,
} from "./helpers/checkout";
import { newPlayer, signAs } from "./support/packs";

// Mallory bought Packs on 50 token pages from 50 addresses and kept the Cards. She now asks each checkout for a sale
// quote, again and again: each visitor stays under its own limit, so only the server's budget stops what Kasor asks
// Collector Crypt and Jupiter. Ana, an honest Player, sells in the same minute.
async function setup() {
  const { w, depsOf } = publicWorld();
  const deps = depsOf();
  const ana = await newPlayer();
  const built: string[] = [];
  const swapReads = new Map<string, SwapRead>();
  let failing: Error | undefined;
  const build = async (kind: string, wallet: string) => {
    if (failing) {
      built.push(`${kind} failed`);
      throw failing;
    }
    built.push(kind);
    return {
      transaction: Buffer.from(unsignedFor(ana, `${kind} ${built.length} ${wallet}`), "base64"),
      validUntil: w.height + 150n,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      feeLamports: 15000,
    };
  };
  deps.readSwap = async (signature) => swapReads.get(signature);
  deps.swaps = {
    balance: async () => SALE_USDC,
    issue: (input) => build("swap", input.wallet),
    issueSale: async (input) => ({
      ...(await build("sale", input.wallet)),
      sale: SALE_USDC,
      quoteExpiresAt: w.now / 1000 + 300,
    }),
    send: async () => {},
  };
  const routes = createCheckoutRoutes(deps);
  const call = async (path: string, body: object, visitor: string) => {
    const response = await routes.handle(
      new Request(`https://kasor.app/api/checkout/sessions${path}`, {
        method: "POST",
        headers: { "x-real-ip": visitor, "x-kasor-approval": "1" },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, ...(await response.json()) };
  };
  /** A public checkout on FROG's page whose Pack was paid for and revealed its Card. */
  const revealed = async (player: KeyPairSigner | string, visitor: string) => {
    const wallet = typeof player === "string" ? player : player.address;
    const opened = await call("", { wallet, destination: FROG }, visitor);
    expect(opened.status).toBe(201);
    const id: string = opened.session.id;
    expect(await routes.beforeReserve(id, "pokemon_25", wallet)).toBeUndefined();
    w.purchases.set(`p-${id}`, purchase({ wallet }));
    expect(await routes.bindPurchase(id, `p-${id}`, true, "pokemon_25")).toBeUndefined();
    w.purchases.set(
      `p-${id}`,
      purchase({
        wallet,
        payment: "paid",
        hold: "used",
        card: { address: CARD, name: "Pikachu", imageUrl: null },
      }),
    );
    const ask = (action: string, body: object = {}) =>
      call(`/${id}/${action}`, { secret: opened.secret, ...body }, visitor);
    return { id, ask, secret: opened.secret };
  };
  const fail = (error: Error | undefined) => {
    failing = error;
  };
  /** The chain shows Ana's sale and its swap finalized. */
  const landed = (signature: string) => {
    w.attempts.set(signature, "landed");
    w.sales.set(
      signature,
      sale({
        signers: [ana.address],
        instructions: [{ program: CORE, accounts: [CARD, ana.address] }],
        usdcChange: { [CC_PAYER]: -SALE_USDC, "jupiter-pool": SALE_USDC },
      }),
    );
    swapReads.set(signature, {
      failed: false,
      signers: [ana.address],
      usdcChange: 0n,
      received: 41_200n,
      decimals: 6,
      blockTime: w.now / 1000 + 60,
      slot: 700n,
    });
  };
  const state = async (id: string) =>
    (await (await routes.handle(new Request(`https://kasor.app/api/checkout/sessions/${id}`))).json()).session
      .state;
  /** Ana signs the sale she was given; Kasor sends it and it lands. */
  const sells = async (
    checkout: Awaited<ReturnType<typeof revealed>>,
    { transaction, approvalId }: { transaction: string; approvalId: string },
  ) => {
    const sent = await checkout.ask("sell", {
      approvalId,
      signedTransaction: await signAs(ana, transaction),
    });
    expect(sent).toMatchObject({ status: 202, code: "SALE_SENT" });
    landed(sent.session.salePending);
    expect(await state(checkout.id)).toBe("sold");
  };
  const t = { deps, w, routes, ana, built, revealed, fail, sells, state };
  return t;
}

/** Mallory's flood: each of her checkouts asks for a quote four times, each from its own address. */
async function flood(t: Awaited<ReturnType<typeof setup>>, wallets: string[], net: string) {
  const answers = [];
  for (const [i, wallet] of wallets.entries()) {
    const own = await t.revealed(wallet, `${net}.${i}`);
    let approvalId: string | undefined;
    for (let k = 0; k < SESSION_BUILDS; k++) {
      const reply = await own.ask("sell-quote", { approvalId });
      approvalId = reply.approvalId;
      answers.push(reply);
    }
  }
  return answers;
}

const refusedWith = (answers: { status: number; code?: string; error?: string }[], code: string) => {
  const refused = answers.filter((a) => a.status !== 200);
  for (const r of refused) {
    expect(r).toMatchObject({ status: 429, code });
    expect(r.error).toBe(limitSentence(Number(/\d+/.exec(r.error ?? "")?.[0])));
  }
  return refused.length;
};

const SALES_ROOM = BUILDS_PER_MINUTE - KEPT_FOR_FINISHING;

const mallory = "Ma11ory1111111111111111111111111111111111111";

it("stops Mallory's 50 checkouts from one wallet at her own share, so Ana's sale asked after them goes through", async () => {
  const t = await setup();
  const answers = await flood(t, Array(50).fill(mallory), "10.1.0");
  expect(t.built).toHaveLength(WALLET_BUILDS);
  // Each checkout that was given a quote is handed the same one again; every other ask is refused.
  expect(refusedWith(answers, "WALLET_ISSUE_LIMIT")).toBe((50 - WALLET_BUILDS) * SESSION_BUILDS);

  const ana = await t.revealed(t.ana, "10.0.0.1");
  const quote = await ana.ask("sell-quote");
  expect(quote.status).toBe(200);
  await t.sells(ana, quote);
  expect(t.built).toHaveLength(WALLET_BUILDS + 1);
});

it("refuses Mallory's 50 checkouts from 50 wallets past the server's budget, and Ana's sale already asked still lands", async () => {
  const t = await setup();
  const ana = await t.revealed(t.ana, "10.0.0.1");
  const quote = await ana.ask("sell-quote");
  expect(quote.status).toBe(200);

  const wallets = await Promise.all(Array.from({ length: 50 }, async () => (await newPlayer()).address));
  const answers = await flood(t, wallets, "10.1.1");
  expect(t.built).toHaveLength(SALES_ROOM);
  expect(refusedWith(answers, "QUOTES_BUSY")).toBe((50 - (SALES_ROOM - 1)) * SESSION_BUILDS);

  // Handing back her quote, accepting her signature, sending and settling build nothing.
  expect((await ana.ask("sell-quote", { approvalId: quote.approvalId })).transaction).toBe(quote.transaction);
  await t.sells(ana, quote);
  expect(t.built).toHaveLength(SALES_ROOM);

  // A new sale asked in that minute waits for it.
  const later = await t.revealed(await newPlayer(), "10.0.0.2");
  expect(refusedWith([await later.ask("sell-quote")], "QUOTES_BUSY")).toBe(1);
  t.w.now += 60_000;
  expect((await later.ask("sell-quote")).status).toBe(200);
});

it("keeps room for the swap that finishes a sale already on the chain", async () => {
  const t = await setup();
  const ben = await newPlayer();
  const two = await t.revealed(ben, "10.0.0.2");
  const wallets = await Promise.all(
    Array.from({ length: BUILDS_PER_MINUTE }, async () => (await newPlayer()).address),
  );
  await flood(t, wallets, "10.1.2");
  expect(t.built).toHaveLength(SALES_ROOM);

  // Ben sold with his own wallet's approval; the swap into FROG is what is left of his checkout.
  t.w.sales.set(
    "5".repeat(88),
    sale({
      signers: [ben.address, CC_PAYER],
      instructions: [{ program: CORE, accounts: [CARD, ben.address] }],
      usdcChange: { [ben.address]: SALE_USDC, [CC_PAYER]: -SALE_USDC },
    }),
  );
  expect(await two.ask("sold", { signature: "5".repeat(88), sellFor: "token" })).toMatchObject({
    status: 200,
  });
  expect(await two.ask("swap-quote")).toMatchObject({ status: 200 });
  expect(t.built.at(-1)).toBe("swap");
  expect(t.built).toHaveLength(SALES_ROOM + 1);
});

it("bounds an App's sales by its share but not the swaps that finish them", () => {
  let at = 0;
  const budget = issueBudget(() => at);
  const session = (i: number) => ({ id: `s${i}`, kind: "app", app: "perps", wallet: `w${i}` }) as never;
  for (let i = 0; i < APP_BUILDS; i++) expect(budget.start(session(i), false)).toBeTypeOf("function");
  expect(budget.start(session(APP_BUILDS), false)).toMatchObject({ status: 429, code: "APP_ISSUE_LIMIT" });
  expect(budget.start(session(APP_BUILDS), true)).toBeTypeOf("function");
  at += 60_001;
  expect(budget.start(session(APP_BUILDS), false)).toBeTypeOf("function");
});

it("bounds a public checkout's builds and remembers its failed build, as an App's", async () => {
  const t = await setup();
  const one = await t.revealed(t.ana, "10.0.0.3");
  for (let i = 0; i < WALLET_BUILDS; i++) {
    expect((await one.ask("sell-quote")).status).toBe(200);
    // A quote past its last block is built again.
    t.w.height += 200n;
  }
  expect(await one.ask("sell-quote")).toMatchObject({ status: 429, code: "WALLET_ISSUE_LIMIT" });
  expect(t.built).toHaveLength(WALLET_BUILDS);

  const other = await t.revealed(await newPlayer(), "10.0.0.4");
  t.fail(new SwapRefused("No swap route can buy it with USDC right now."));
  const first = await other.ask("sell-quote");
  expect(first).toMatchObject({ status: 503, code: "NO_SWAP" });
  t.fail(undefined);
  t.w.now += 19_999;
  expect(await other.ask("sell-quote")).toEqual(first);
  expect(t.built).toHaveLength(WALLET_BUILDS + 1);
  t.w.now++;
  expect((await other.ask("sell-quote")).status).toBe(200);
});

it("leaves Ana room to sell after two wallets ask again for six kept Cards", async () => {
  const t = await setup();
  const cards: Awaited<ReturnType<typeof t.revealed>>[] = [];
  for (const wallet of [mallory, (await newPlayer()).address]) {
    for (let i = 0; i < 3; i++) {
      const card = await t.revealed(wallet, `10.1.3.${cards.length}`);
      expect((await card.ask("keep")).status).toBe(200);
      cards.push(card);
    }
  }
  const ask = async () => {
    const answers = [];
    for (const card of cards) answers.push(await card.ask("sell-quote"));
    return answers;
  };
  const first = await ask();
  for (const [n, card] of cards.entries())
    if (first[n].approvalId) await card.ask("cancel-approval", { approvalId: first[n].approvalId });
  t.w.now += 41000;
  t.w.height += 103n;
  const again = await ask();
  const ana = await t.revealed(t.ana, "10.0.0.1");
  expect((await ana.ask("sell-quote")).status).toBe(200);
  expect(refusedWith(first, "WALLET_ISSUE_LIMIT")).toBe(2);
  expect(refusedWith(again, "WALLET_ISSUE_LIMIT")).toBe(6);
  expect(t.built).toHaveLength(5);
});

it("allows finishing swaps after two sales and still caps a session at four builds", () => {
  const budget = issueBudget(() => 1000);
  const session = { id: "pack", kind: "public", wallet: "Ana" } as never;
  expect(budget.start(session, false)).toBeTypeOf("function");
  expect(budget.start(session, false)).toBeTypeOf("function");
  expect(budget.start(session, false)).toMatchObject({ code: "WALLET_ISSUE_LIMIT" });
  expect(budget.start(session, true)).toBeTypeOf("function");
  expect(budget.start(session, true)).toBeTypeOf("function");
  expect(budget.start(session, true)).toMatchObject({ code: "SESSION_ISSUE_LIMIT" });
});

it.each(["clock", "blocks"] as const)("protects the first press through signing (%s)", async (why) => {
  const t = await setup();
  const { id, ask } = await t.revealed(t.ana, "10.0.0.1");
  const first = await ask("sell-quote");
  const approvalId = first.approvalId;
  expect(approvalId).toMatch(/^[0-9a-f]{32}$/);
  const signedTransaction = await signAs(t.ana, first.transaction);
  t.w.now += why === "clock" ? 40_001 : 10_000;
  if (why === "blocks") t.w.height += 101n;
  expect(await t.state(id)).toBe("revealed");
  expect(await ask("cancel-approval", { secret: "wrong", approvalId })).toMatchObject({
    code: "WRONG_SECRET",
  });
  expect(await ask("sell-quote")).toMatchObject({
    status: 409,
    code: "APPROVAL_PENDING",
    error: `Another sale approval is open. If your wallet shows no request, try again in ${why === "clock" ? 20 : 50} seconds.`,
  });
  expect(await ask("sell-quote", { approvalId })).toMatchObject({
    approvalId,
    transaction: first.transaction,
  });
  expect(await ask("keep")).toMatchObject({
    status: 409,
    error: `A sale approval is open. If you leave it unsigned, try Keep again in ${why === "clock" ? 20 : 50} seconds. If your wallet shows the request, you can cancel it there.`,
  });
  for (const wrong of [undefined, "other"])
    expect(await ask("sell", { approvalId: wrong, signedTransaction })).toMatchObject({
      code: "SALE_NOT_ISSUED",
    });
  expect(await ask("sell", { approvalId, signedTransaction })).toMatchObject({ code: "SALE_SENT" });
  expect(await ask("sell", { signedTransaction })).toMatchObject({ code: "SALE_NOT_ISSUED" });
  expect(await ask("sell", { approvalId, signedTransaction })).toMatchObject({ code: "SALE_SENT" });
  expect(t.built).toEqual(["sale"]);
});

it.each(["cancel", "expire"])("an unanswered approval ends by %s", async (reason) => {
  const t = await setup();
  const { ask } = await t.revealed(t.ana, "10.0.0.1");
  const first = await ask("sell-quote");
  const approvalId = first.approvalId;
  if (reason === "cancel") expect((await ask("cancel-approval", { approvalId })).status).toBe(200);
  else t.w.now += 60000;
  expect(
    await ask("sell", { approvalId, signedTransaction: await signAs(t.ana, first.transaction) }),
  ).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect((await ask("keep")).status).toBe(200);
  const next = await ask("sell-quote");
  expect(next.approvalId).not.toBe(approvalId);
  expect((await ask("cancel-approval", { approvalId })).status).toBe(200);
  expect(await ask("sell-quote")).toMatchObject({ code: "APPROVAL_PENDING" });
  expect(
    await ask("sell", {
      approvalId: next.approvalId,
      signedTransaction: await signAs(t.ana, next.transaction),
    }),
  ).toMatchObject({ code: "SALE_SENT" });
});

it.each(["open wallet", "old client", "rollback"])(
  "accepts the original exact sale across deploy (%s)",
  async (mode) => {
    const t = await setup();
    const { id, ask, secret } = await t.revealed(t.ana, "10.0.0.1");
    const oldStore = () => {
      const row = t.deps.store.get(id) ?? expect.fail();
      const i = row.issuedSwap ?? expect.fail();
      expect(
        t.deps.store.issueSaleSwap(
          row,
          { ...i, sale: i.sale ?? expect.fail(), approval: undefined },
          t.w.now,
        ),
      ).toBe(true);
    };
    const url = `https://kasor.app/api/checkout/sessions/${id}/sell-quote`;
    if (mode === "rollback") {
      vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
        const req = new Request(`https://kasor.app${path}`, init);
        if (path.endsWith("-quote")) {
          expect(req.headers.get("x-kasor-approval")).toBe("1");
          const response = await t.routes.handle(req);
          const body = await response.json();
          delete body.approvalId;
          oldStore();
          return Response.json(body);
        }
        expect(JSON.parse(String(init.body))).not.toHaveProperty("approvalId");
        return t.routes.handle(req);
      });
      try {
        const issued = await tokenCheckoutApi.sellQuote(id, secret);
        const signed = await signAs(t.ana, Buffer.from(issued.transaction).toString("base64"));
        expect(
          (await tokenCheckoutApi.sendSale(id, secret, Buffer.from(signed, "base64"), issued.approvalId))
            .salePending,
        ).toBeTruthy();
      } finally {
        vi.unstubAllGlobals();
      }
      return;
    }
    const q = await (
      await t.routes.handle(new Request(url, { method: "POST", body: JSON.stringify({ secret }) }))
    ).json();
    if (mode === "open wallet") oldStore();
    expect(
      await ask("sell", { signedTransaction: await signAs(t.ana, unsignedFor(t.ana, "different message")) }),
    ).toMatchObject({ code: "SALE_NOT_ISSUED" });
    t.w.now += 41000;
    expect(await ask("sell-quote")).toMatchObject({ code: "APPROVAL_PENDING" });
    expect(await ask("sell", { signedTransaction: await signAs(t.ana, q.transaction) })).toMatchObject({
      code: "SALE_SENT",
    });
  },
);
it("refuses Keep while a previously kept Card has a signed sale in flight", async () => {
  const t = await setup();
  const { ask } = await t.revealed(t.ana, "10.0.0.1");
  expect((await ask("keep")).status).toBe(200);
  const q = await ask("sell-quote");
  expect(
    (await ask("sell", { approvalId: q.approvalId, signedTransaction: await signAs(t.ana, q.transaction) }))
      .code,
  ).toBe("SALE_SENT");
  expect(await ask("keep")).toMatchObject({ code: "SALE_PENDING" });
});

it.each([true, false])("binds the swap to the quoting client's declared support (%s)", async (aware) => {
  const t = await setup();
  const { id, ask, secret } = await t.revealed(t.ana, "10.0.0.1");
  const wallet = t.ana.address;
  const signature = "5".repeat(88);
  t.w.sales.set(
    signature,
    sale({
      signers: [wallet, CC_PAYER],
      instructions: [{ program: CORE, accounts: [CARD, wallet] }],
      usdcChange: { [wallet]: SALE_USDC, [CC_PAYER]: -SALE_USDC },
    }),
  );
  expect((await ask("sold", { signature, sellFor: "token" })).status).toBe(200);
  const q = aware
    ? await ask("swap-quote")
    : await (
        await t.routes.handle(
          new Request(`https://kasor.app/api/checkout/sessions/${id}/swap-quote`, {
            method: "POST",
            body: JSON.stringify({ secret }),
          }),
        )
      ).json();
  expect(t.deps.store.get(id)?.issuedSwap?.approval?.required).toBe(aware);
  expect(await ask("swap-quote")).toMatchObject({
    error: "Another swap approval is open. If your wallet shows no request, try again in 60 seconds.",
  });
  t.w.now += 14_500;
  expect(await ask("keep-usdc")).toMatchObject({
    status: 409,
    code: "APPROVAL_PENDING",
    error:
      "A swap approval is open. If you leave it unsigned, try Keep again in 46 seconds. If your wallet shows the request, you can cancel it there.",
  });
  const signedTransaction = await signAs(t.ana, q.transaction);
  if (aware) expect(await ask("swap", { signedTransaction })).toMatchObject({ code: "SWAP_NOT_ISSUED" });
  expect(
    await ask("swap", { signedTransaction, approvalId: aware ? q.approvalId : undefined }),
  ).toMatchObject({ code: "SWAP_SENT" });
});

it.each(["legacy-handed", "pre-deploy"])(
  "confirms a short %s quote from an old public tab without changing its expiry",
  async (kind) => {
    const t = await setup();
    const { id, secret, ask } = await t.revealed(t.ana, "10.0.0.1");
    const old = async (action: string, body = {}) => {
      const res = await t.routes.handle(
        new Request(`https://kasor.app/api/checkout/sessions/${id}/${action}`, {
          method: "POST",
          body: JSON.stringify({ secret, ...body }),
        }),
      );
      return { status: res.status, ...(await res.json()) };
    };
    const first = await old("sell-quote");
    expect(first.status).toBe(200);
    const shown = 45_000n;
    expect(BigInt(first.quote.outAmount) * 100n).toBeLessThan(shown * 95n);
    if (kind === "pre-deploy") {
      const row = t.deps.store.get(id) ?? expect.fail();
      const issue = row.issuedSwap ?? expect.fail();
      expect(
        t.deps.store.issueSaleSwap(
          row,
          { ...issue, sale: issue.sale ?? expect.fail(), approval: undefined },
          t.w.now,
        ),
      ).toBe(true);
    }
    const original = t.deps.store.get(id)?.issuedSwap;
    t.w.now += 41_000;
    expect(await ask("sell-quote")).toMatchObject({ code: "APPROVAL_PENDING" });
    const confirm = await old("sell-quote");
    expect(confirm).toMatchObject({
      status: 200,
      transaction: first.transaction,
      quote: {
        inAmount: first.quote.inAmount,
        outAmount: first.quote.outAmount,
        validUntil: first.quote.validUntil,
        validForSecs: 19,
      },
    });
    expect(t.deps.store.get(id)?.issuedSwap).toEqual(original);
    expect(await old("sell", { signedTransaction: await signAs(t.ana, confirm.transaction) })).toMatchObject({
      status: 202,
      code: "SALE_SENT",
    });
    expect(t.built).toEqual(["sale"]);
  },
);

it("an old tab cannot claim an ID-aware public approval", async () => {
  const t = await setup();
  const { id, secret, ask } = await t.revealed(t.ana, "10.0.0.1");
  const q = await ask("sell-quote");
  const res = await t.routes.handle(
    new Request(`https://kasor.app/api/checkout/sessions/${id}/sell-quote`, {
      method: "POST",
      body: JSON.stringify({ secret }),
    }),
  );
  expect(await res.json()).toMatchObject({ code: "APPROVAL_PENDING" });
  expect((await ask("sell", { signedTransaction: await signAs(t.ana, q.transaction) })).code).toBe(
    "SALE_NOT_ISSUED",
  );
});
