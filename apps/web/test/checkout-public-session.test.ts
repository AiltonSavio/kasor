import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { CheckoutApp } from "@/server/checkout/apps";
import { type CheckoutPurchase, createCheckoutRoutes, type SaleRead } from "@/server/checkout/routes";
import { saleFromTransaction } from "@/server/checkout/sale";
import { openCheckoutStore } from "@/server/checkout/store";
import type { SwapAttempt } from "@/server/checkout/swapAttempt";
import compressed from "./fixtures/cnft-delivery-devnet.json";
import { address, ana, draft, fixture } from "./helpers/tokenCreator";

const T0 = 1_800_000_000_000;
const ANA = "8xAnA1111111111111111111111111111111111111";
const BEN = "9xBen2222222222222222222222222222222222222";
const FROG = "FroG333333333333333333333333333333333333pump";
const USDC = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
const CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const CC_PAYER = "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv";
const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const SALE_1 = `${"5".repeat(87)}1`;
const BASE = "https://kasor.test";
const KEY = "ck_test_7f3a9c1e5b2d4f6a8c0e1b3d5f7a9c1e";
const delivered = { address: CARD, name: "Pikachu PSA 9", imageUrl: null };

const perps: CheckoutApp = {
  id: "ben-perps",
  name: "Ben's Perps",
  returnUrls: ["https://perps.example/deposit"],
  theme: { accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" },
  packs: ["pokemon_25"],
  alwaysSell: false,
  keyHash: createHash("sha256").update(KEY).digest("hex"),
};

type World = {
  now: number;
  purchases: Map<string, CheckoutPurchase>;
  sales: Map<string, SaleRead>;
  /** The Packs each destination's checkout offers now; USDC under "usdc". */
  /** The Packs on sale, whatever the checkout's token. */
  onSale: string[];
  ids: number;
  /** The chain's block height, and what it says of each attempt the server asks after (with the height it gave). */
  height: bigint;
  attempts: Map<string, SwapAttempt>;
  asked: [string, bigint][];
};

let dir: string;
let w: World;
let routes: ReturnType<typeof createCheckoutRoutes>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "checkout-public-"));
  w = {
    now: T0,
    purchases: new Map(),
    sales: new Map(),
    onSale: ["pokemon_25", "pokemon_50"],
    ids: 0,
    height: 1_000n,
    attempts: new Map(),
    asked: [],
  };
  routes = createCheckoutRoutes(depsOf());
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const depsOf = (): Parameters<typeof createCheckoutRoutes>[0] => ({
  network: "devnet",
  apps: () => [perps],
  store: openCheckoutStore({ file: join(dir, "checkout.sqlite"), network: "devnet" }),
  now: () => w.now,
  newId: () => (++w.ids).toString(16).padStart(32, "0"),
  purchaseOf: async (id) => w.purchases.get(id),
  purchaseWithCard: async (card) =>
    [...w.purchases].reverse().find(([, p]) => p.delivered && p.card?.address === card)?.[0],
  readSale: async (signature) => w.sales.get(signature),
  readSwap: async () => undefined,
  depositQuote: () => undefined,
  buybackPayers: [CC_PAYER],
  packsOnSale: async () => w.onSale,
  chain: {
    attempt: async (signature, validUntil) => {
      w.asked.push([signature, validUntil]);
      return w.attempts.get(signature) ?? "unknown";
    },
    blockHeight: async () => w.height,
  },
});

type Answer = {
  code?: string;
  secret?: string;
  session: Record<string, unknown>;
  sessions: unknown[];
  cards: unknown[];
};
const call = async (method: "GET" | "POST", path: string, body?: unknown, key?: string) => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  const response = await routes.handle(
    new Request(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: response.status, body: (await response.json()) as Answer };
};

const openFor = async (destination: string | null = FROG, wallet = ANA) => {
  const reply = await call("POST", "/api/checkout/sessions", { destination, wallet, source: "direct" });
  expect(reply.status).toBe(201);
  return { id: reply.body.session.id as string, secret: reply.body.secret as string };
};

const purchase = (over: Partial<CheckoutPurchase> = {}): CheckoutPurchase => ({
  wallet: ANA,
  packType: "pokemon_25",
  price: 25_000_000n,
  payment: "unsigned",
  hold: "live",
  signature: null,
  card: null,
  ...over,
});

/** What the pack route does around its reservation: ask, reserve (here: record the Purchase), bind. */
const reserve = async (
  session: string,
  packType: string,
  purchaseId: string,
  opts: { wallet?: string; created?: boolean } = {},
) => {
  const wallet = opts.wallet ?? ANA;
  const refused = await routes.beforeReserve(session, packType, wallet);
  if (refused) return refused;
  if (opts.created !== false) w.purchases.set(purchaseId, purchase({ packType, wallet }));
  return routes.bindPurchase(session, purchaseId, opts.created !== false, packType);
};

const sale = (over: Partial<SaleRead> = {}): SaleRead => ({
  failed: false,
  signers: [CC_PAYER, ANA],
  instructions: [{ program: CORE, accounts: [CARD, ANA] }],
  usdcChange: { [ANA]: 31_000_000n, [CC_PAYER]: -31_000_000n },
  blockTime: T0 / 1000 + 60,
  slot: 700n,
  ...over,
});

const revealed = async (destination: string | null = FROG) => {
  const opened = await openFor(destination);
  await reserve(opened.id, "pokemon_25", "p1");
  w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1", card: delivered }));
  return opened;
};
const read = async (id: string) => (await call("GET", `/api/checkout/sessions/${id}`)).body.session;

describe("Ana opens a checkout for a token, with no App", () => {
  it("opens for her wallet and FROG, offering the Packs FROG's checkout offers now, and hands her a secret once", async () => {
    const reply = await call("POST", "/api/checkout/sessions", {
      destination: FROG,
      wallet: ANA,
      source: "direct",
    });
    expect(reply.status).toBe(201);
    expect(reply.body.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(reply.body.session).toEqual({
      id: expect.any(String),
      kind: "public",
      state: "opened",
      destination: FROG,
      wallet: ANA,
      source: "direct",
      packs: ["pokemon_25", "pokemon_50"],
    });
    expect(await read(reply.body.session.id as string)).not.toHaveProperty("secret");
  });

  it("takes USDC as the destination, named by its mint or by null, and keeps null", async () => {
    expect(
      (await call("POST", "/api/checkout/sessions", { destination: null, wallet: ANA })).body.session,
    ).toMatchObject({ destination: null, packs: ["pokemon_25", "pokemon_50"] });
    expect(
      (await call("POST", "/api/checkout/sessions", { destination: USDC, wallet: ANA })).body.session,
    ).toMatchObject({ destination: null });
  });

  it("refuses when no Pack is on sale, a bad wallet or token, and a request that mixes App and public fields", async () => {
    w.onSale = [];
    const cases: [Record<string, unknown>, string | undefined, string][] = [
      [{ destination: FROG, wallet: ANA }, undefined, "NO_PACKS"],
      [{ destination: "not-a-mint", wallet: ANA }, undefined, "BAD_DESTINATION"],
      // SOL's arrival is measured in lamports, where fees and rent blur it: not offered until a real swap proves it.
      [
        { destination: "So11111111111111111111111111111111111111112", wallet: ANA },
        undefined,
        "SOL_NOT_OFFERED",
      ],
      [{ wallet: ANA }, undefined, "BAD_DESTINATION"],
      [{ destination: null, wallet: "nope" }, undefined, "BAD_WALLET"],
      [{ destination: null, wallet: ANA, source: "page" }, undefined, "BAD_SOURCE"],
      [
        { destination: null, wallet: ANA, app: "ben-perps", returnUrl: "https://perps.example/deposit" },
        KEY,
        "MIXED",
      ],
      [{ destination: null, wallet: ANA }, KEY, "MIXED"],
    ];
    for (const [body, key, code] of cases)
      expect((await call("POST", "/api/checkout/sessions", body, key)).body.code, JSON.stringify(body)).toBe(
        code,
      );
  });

  it("is off where the server offers no token checkout", async () => {
    const off = createCheckoutRoutes({
      network: "devnet",
      apps: () => [perps],
      store: openCheckoutStore({ file: join(dir, "off.sqlite"), network: "devnet" }),
      now: () => w.now,
      newId: () => "e".repeat(32),
      purchaseOf: async () => undefined,
      purchaseWithCard: async () => undefined,
      readSale: async () => undefined,
      readSwap: async () => undefined,
      depositQuote: () => undefined,
      buybackPayers: [CC_PAYER],
    });
    const reply = await off.handle(
      new Request(`${BASE}/api/checkout/sessions`, {
        method: "POST",
        body: JSON.stringify({ destination: FROG, wallet: ANA }),
      }),
    );
    expect(reply.status).toBe(503);
    expect(await reply.json()).toMatchObject({ code: "CHECKOUT_OFF" });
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
    const list = await call("GET", `/api/checkout/sessions?wallet=${ANA}`);
    expect(list.body.sessions[0]).toMatchObject({ id, stuck });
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
    expect(await routes.beforeReserve(id, "pokemon_25", ANA)).toBeUndefined();
    w.purchases.set("late", purchase());
    w.onSale = ["pokemon_50"];
    expect(await routes.bindPurchase(id, "late", true, "pokemon_25")).toMatchObject({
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
    expect(await routes.bindPurchase(id, "p2", false, "pokemon_50")).toMatchObject({
      code: "NOT_THIS_CHECKOUT",
    });
  });

  it("binds a replayed reservation again only when it is already this checkout's, and only for the Pack asked for", async () => {
    const { id } = await openFor();
    expect(await reserve(id, "pokemon_50", "p1")).toBeUndefined();
    expect(await reserve(id, "pokemon_50", "p1", { created: false })).toBeUndefined();
    // Ana switched to the $25 Pack and replayed her attempt: the purchase record answered with the $50 one.
    expect(await routes.beforeReserve(id, "pokemon_25", ANA)).toBeUndefined();
    expect(await routes.bindPurchase(id, "p1", false, "pokemon_25")).toMatchObject({ code: "NOT_THIS_PACK" });
    // A Rip reservation Ana made outside any checkout is not adopted by a replay.
    w.purchases.set("rip", purchase());
    const fresh = await openFor();
    expect(await routes.bindPurchase(fresh.id, "rip", false, "pokemon_25")).toMatchObject({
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
    expect(await read(id)).not.toHaveProperty("pack");
    w.purchases.set("p3", purchase({ packType: "pokemon_50", payment: "paid", hold: "used" }));
    expect(await read(id)).toMatchObject({ state: "paid", pack: { code: "pokemon_50" } });
  });
});

describe("after the reveal", () => {
  it("keeps the Card only with the secret Ana was handed", async () => {
    const { id, secret } = await revealed();
    expect(await call("POST", `/api/checkout/sessions/${id}/keep`, {})).toMatchObject({
      status: 401,
      body: { code: "WRONG_SECRET" },
    });
    expect(await call("POST", `/api/checkout/sessions/${id}/keep`, { secret: "0".repeat(64) })).toMatchObject(
      {
        status: 401,
      },
    );
    expect(await call("POST", `/api/checkout/sessions/${id}/keep`, { secret })).toMatchObject({
      status: 200,
      body: { session: { state: "kept", card: delivered } },
    });
  });

  it("ends sold for the USDC Collector Crypt paid Ana, and keeps the sale's slot for the swap to follow", async () => {
    const { id, secret } = await revealed();
    w.sales.set(SALE_1, sale());
    const reply = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    expect(reply).toMatchObject({
      status: 200,
      body: {
        session: { state: "sold", sale: { signature: SALE_1, amount: "31000000" }, destination: FROG },
      },
    });
  });

  it("survives restart after a lost answer and refuses to replace an unresolved sale", async () => {
    const { id, secret } = await revealed(null);
    const path = `/api/checkout/sessions/${id}/sold`;
    await call("POST", path, { signature: SALE_1, secret });
    routes = createCheckoutRoutes(depsOf());
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    const second = await call("POST", path, { signature: "4".repeat(88), secret });
    expect(second).toMatchObject({ status: 409, body: { code: "SALE_PENDING" } });
    w.sales.set(SALE_1, sale());
    routes = createCheckoutRoutes(depsOf());
    const receipt = {
      state: "sold",
      destination: null,
      wallet: ANA,
      card: delivered,
      pack: { price: "25000000", signature: "Pay1" },
      sale: { signature: SALE_1, amount: "31000000" },
    };
    expect(await read(id)).toMatchObject(receipt);
    expect((await call("POST", path, { signature: SALE_1, secret })).body.session).toMatchObject(receipt);
    expect((await call("GET", `/api/checkout/sessions?wallet=${ANA}`)).body.sessions).toEqual([]);
  });

  it("recovers the expiry bound after a block height outage without losing the pending signature", async () => {
    const { id, secret } = await revealed();
    const deps = depsOf();
    routes = createCheckoutRoutes({
      ...deps,
      chain: {
        attempt: async () => "unknown",
        blockHeight: async () => {
          throw new Error("offline");
        },
      },
    });
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    routes = createCheckoutRoutes(depsOf());
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    w.attempts.set(SALE_1, "expired");
    expect(await read(id)).not.toHaveProperty("salePending");
    expect(w.asked.at(-1)).toEqual([SALE_1, 1151n]);
  });

  it("requires the actual USDC payer to sign and cover the full wallet gain", async () => {
    routes = createCheckoutRoutes({ ...depsOf(), buybackPayers: [CC_PAYER, BEN] });
    const { id, secret } = await revealed();
    for (const change of [
      { [ANA]: 31_000_000n, [BEN]: -31_000_000n, [CC_PAYER]: 0n },
      { [ANA]: 31_000_000n, [CC_PAYER]: -1n, [BEN]: 0n },
    ]) {
      w.sales.set(SALE_1, sale({ usdcChange: change }));
      expect(
        await call("POST", `/api/checkout/sessions/${id}/sold`, { secret, signature: SALE_1 }),
      ).toMatchObject({ status: 400, body: { code: "SALE_NOT_FROM_BUYBACK" } });
    }
  });

  it.each(["reported", "pending"])("rechecks the paid Purchase before recording a %s sale", async (mode) => {
    const { id, secret } = await revealed();
    const path = `/api/checkout/sessions/${id}/sold`;
    const post = () => call("POST", path, { signature: SALE_1, secret });
    if (mode === "pending") await post();
    routes = createCheckoutRoutes({
      ...depsOf(),
      readSale: async () => {
        w.purchases.set("p1", purchase({ payment: "failed" }));
        return sale();
      },
    });
    if (mode === "reported") expect((await post()).body.code).toBe("NOT_REVEALED");
    expect((await read(id)).state).toBe("opened");
  });

  it("matches a compressed sale by the transferred leaf, never by an unrelated account", async () => {
    const { id, secret } = await revealed();
    const path = `/api/checkout/sessions/${id}/sold`;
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
    expect((await call("POST", path, { signature: SALE_1, secret })).body.code).toBe("SALE_NOT_THIS_CARD");
    w.purchases.set("p1", purchase({ payment: "paid", card: { ...delivered, address: compressed.card } }));
    expect((await call("POST", path, { signature: SALE_1, secret })).body.session).toMatchObject({
      state: "sold",
      sale: { amount: "31000000" },
    });
  });

  it("takes a sale only with the secret: anyone can find Ana's checkout by her wallet", async () => {
    const { id } = await revealed();
    const ben = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    expect(ben).toMatchObject({ status: 401, body: { code: "WRONG_SECRET" } });
    expect(await read(id)).not.toHaveProperty("salePending");
  });

  it("forgets a reported sale that landed but is not this Card's sale, so Ana may keep it", async () => {
    const { id, secret } = await revealed();
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    w.sales.set(SALE_1, sale({ instructions: [{ program: CORE, accounts: ["OtherCard1", ANA] }] }));
    expect(await read(id)).not.toHaveProperty("salePending");
    expect((await call("POST", `/api/checkout/sessions/${id}/keep`, { secret })).body.session).toMatchObject({
      state: "kept",
    });
  });

  it("forgets a sale that was signed and never landed once it can no longer land, so Ana may keep the Card", async () => {
    const { id, secret } = await revealed();
    // Her wallet signed it and the window reported it; the send was lost.
    const reported = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    expect(reported).toMatchObject({ status: 202, body: { code: "SALE_PENDING" } });
    w.height = 1_100n;
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    // Its blockhash existed when the server heard of it, at height 1,000: it lands by 1,151 or never.
    expect(w.asked.at(-1)).toEqual([SALE_1, 1_151n]);
    w.attempts.set(SALE_1, "expired");
    expect(await read(id)).not.toHaveProperty("salePending");
    expect((await call("POST", `/api/checkout/sessions/${id}/keep`, { secret })).body.session).toMatchObject({
      state: "kept",
    });
  });

  it("holds a reported sale the chain has landed but not yet answered for, and ends sold once it does", async () => {
    const { id, secret } = await revealed();
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    w.attempts.set(SALE_1, "landed");
    expect(await read(id)).toMatchObject({ salePending: SALE_1 });
    w.sales.set(SALE_1, sale());
    expect(await read(id)).toMatchObject({ state: "sold" });
  });

  it("ends a kept checkout sold when Ana sells the Card later, with the same checks as before she chose", async () => {
    const { id, secret } = await revealed();
    const path = `/api/checkout/sessions/${id}/sold`;
    await call("POST", `/api/checkout/sessions/${id}/keep`, { secret });
    expect(await call("POST", path, { signature: SALE_1 })).toMatchObject({
      status: 401,
      body: { code: "WRONG_SECRET" },
    });
    w.sales.set(SALE_1, sale({ instructions: [{ program: CORE, accounts: ["OtherCard1", ANA] }] }));
    expect((await call("POST", path, { signature: SALE_1, secret })).body.code).toBe("SALE_NOT_THIS_CARD");
    expect(await read(id)).toMatchObject({ state: "kept" });
    w.sales.set(SALE_1, sale());
    expect(await call("POST", path, { signature: SALE_1, secret })).toMatchObject({
      status: 200,
      body: {
        session: { state: "sold", sale: { signature: SALE_1, amount: "31000000" }, destination: FROG },
      },
    });
  });

  it("settles a later sale of a kept Card that the chain answers for only after the report", async () => {
    const { id, secret } = await revealed();
    await call("POST", `/api/checkout/sessions/${id}/keep`, { secret });
    const reported = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    expect(reported).toMatchObject({
      status: 202,
      body: { session: { state: "kept", salePending: SALE_1 } },
    });
    w.sales.set(SALE_1, sale());
    expect(await read(id)).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
  });

  it("leaves a kept checkout alone once its Card was sold back and pulled again in another checkout", async () => {
    const { id, secret } = await revealed();
    await call("POST", `/api/checkout/sessions/${id}/keep`, { secret });
    const again = await openFor(FROG);
    await reserve(again.id, "pokemon_25", "p2");
    w.purchases.set(
      "p2",
      purchase({ payment: "paid", hold: "used", signature: "Pay2", card: delivered, delivered: true }),
    );
    w.sales.set(SALE_1, sale());
    const old = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    expect(old).toMatchObject({ status: 409, body: { code: "SESSION_ENDED" } });
    expect(await read(id)).toMatchObject({ state: "kept" });
  });

  it("keeps a USDC checkout's kept Card out of its checkout: its own Sell sells it", async () => {
    const { id, secret } = await revealed(null);
    await call("POST", `/api/checkout/sessions/${id}/keep`, { secret });
    w.sales.set(SALE_1, sale());
    const reply = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    expect(reply).toMatchObject({ status: 409, body: { code: "SESSION_ENDED" } });
  });

  it("never turns a sold checkout back to kept", async () => {
    const { id, secret } = await revealed();
    w.sales.set(SALE_1, sale());
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret });
    expect((await call("POST", `/api/checkout/sessions/${id}/keep`, { secret })).body.code).toBe(
      "SESSION_ENDED",
    );
    expect(await read(id)).toMatchObject({ state: "sold" });
  });

  it("answers no App route for Ana's checkout", async () => {
    const { id } = await revealed();
    for (const [method, path] of [
      ["GET", "result"],
      ["GET", `waiting?wallet=${ANA}`],
      ["POST", "claim"],
      ["POST", "continue"],
      ["POST", "swapped"],
    ] as const)
      expect(
        (
          await call(
            method,
            `/api/checkout/sessions/${id}/${path}`,
            method === "POST" ? { signature: SALE_1, into: "0".repeat(32) } : undefined,
            KEY,
          )
        ).body.code,
        path,
      ).toBe("NOT_FOUND");
  });
});

describe("a Card remembers the token page it was bought through", () => {
  const originOf = async (card: string) => call("GET", `/api/checkout/cards/${card}`);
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
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ origin: { card: CARD, session: opened.id, token: FROG, page: null } });
  });

  it("names no token for a USDC checkout, and no checkout for a Card from Kasor's own Packs or one never delivered", async () => {
    const opened = await openFor(null);
    await reserve(opened.id, "pokemon_25", "p1");
    deliver("p1");
    expect((await originOf(CARD)).body).toEqual({
      origin: { card: CARD, session: opened.id, token: null, page: null },
    });
    expect((await originOf(BEN)).body).toEqual({ origin: null });
    w.purchases.clear();
    w.purchases.set("plain", purchase({ card: delivered }));
    expect((await originOf(CARD)).body).toEqual({ origin: null });
  });

  it("follows the Card's newest Purchase: sold back and pulled again on the old home, it has no token any more", async () => {
    const opened = await openFor(FROG);
    await reserve(opened.id, "pokemon_25", "p1");
    deliver("p1");
    deliver("p2", { wallet: BEN });
    expect((await originOf(CARD)).body).toEqual({ origin: null });
  });

  it("names the creator's page a Card was bought through", async () => {
    const page = "b".repeat(32);
    routes = createCheckoutRoutes({
      ...depsOf(),
      published: () => ({ revision: 2, mint: FROG, packs: ["pokemon_25"], owner: BEN }),
    });
    const { body } = await call("POST", "/api/checkout/sessions", {
      wallet: ANA,
      page,
      source: "page",
      revision: 2,
    });
    const id = String(body.session.id);
    await reserve(id, "pokemon_25", "p1");
    deliver("p1");
    expect((await originOf(CARD)).body).toEqual({ origin: { card: CARD, session: id, token: FROG, page } });
  });

  it("refuses an address that is not one", async () => {
    expect((await originOf("not-a-card")).status).toBe(400);
  });
});

describe("Ana finds her checkout again by her wallet", () => {
  it("lists the checkouts her wallet paid for and has not finished, newest first, and nothing of Ben's", async () => {
    const kept = await revealed();
    await call("POST", `/api/checkout/sessions/${kept.id}/keep`, { secret: kept.secret });
    const unpaid = await openFor();
    const paying = await openFor();
    await reserve(paying.id, "pokemon_25", "p2");
    w.purchases.set("p2", purchase({ payment: "paid", hold: "used", card: delivered }));
    w.now += 1000;
    const sold = await openFor(FROG);
    await reserve(sold.id, "pokemon_25", "p3");
    w.purchases.set("p3", purchase({ payment: "paid", hold: "used", card: delivered }));
    w.sales.set(SALE_1, sale({ blockTime: w.now / 1000 + 10 }));
    await call("POST", `/api/checkout/sessions/${sold.id}/sold`, { signature: SALE_1, secret: sold.secret });
    const bens = await openFor(FROG, BEN);
    await reserve(bens.id, "pokemon_25", "p4", { wallet: BEN });
    w.now += 1000;
    // Ana signed and closed the tab while her payment was on its way.
    const onItsWay = await openFor();
    await reserve(onItsWay.id, "pokemon_25", "p5");
    w.purchases.set("p5", purchase({ payment: "accepted", hold: "used", signature: "Pay5" }));

    const list = await call("GET", `/api/checkout/sessions?wallet=${ANA}`);
    expect(list.status).toBe(200);
    // The sold one waits for its swap into FROG on a network where swaps run; on devnet it is finished.
    expect(list.body.sessions.map((s) => (s as { id: string }).id)).toEqual([onItsWay.id, paying.id]);
    expect(list.body.sessions[0]).not.toHaveProperty("secret");
    // Her payment is signed and confirming: the checkout names its Pack, so no screen offers to pay again.
    expect(list.body.sessions[0]).toMatchObject({ state: "opened", confirming: { code: "pokemon_25" } });
    expect(list.body.sessions[1]).not.toHaveProperty("confirming");
    expect(unpaid.id).not.toBe(paying.id);
  });

  it("refuses a list without a wallet", async () => {
    expect((await call("GET", "/api/checkout/sessions?wallet=x")).body.code).toBe("BAD_WALLET");
  });
});

describe("Ana's Cards remember the token page their Pack came from", () => {
  it("names each delivered Card's token and session, kept or USDC, and leaves out undelivered Packs and Ben's", async () => {
    const kept = await revealed();
    await call("POST", `/api/checkout/sessions/${kept.id}/keep`, { secret: kept.secret });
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

    const list = await call("GET", `/api/checkout/cards?wallet=${ANA}`);
    expect(list.status).toBe(200);
    const byCard = (a: unknown, b: unknown) =>
      String((a as { card: string }).card).localeCompare((b as { card: string }).card);
    expect([...list.body.cards].sort(byCard)).toEqual([
      { card: CARD, session: kept.id, token: FROG, page: null },
      { card: "Plain", session: usdc.id, token: null, page: null },
    ]);
  });

  it("names the creator's page a Card was bought through", async () => {
    const page = "b".repeat(32);
    routes = createCheckoutRoutes({
      ...depsOf(),
      published: () => ({ revision: 2, mint: FROG, packs: ["pokemon_25"], owner: BEN }),
    });
    const { body } = await call("POST", "/api/checkout/sessions", {
      wallet: ANA,
      page,
      source: "page",
      revision: 2,
    });
    const id = String(body.session.id);
    await reserve(id, "pokemon_25", "p1");
    w.purchases.set("p1", purchase({ payment: "paid", hold: "used", card: delivered }));
    expect((await call("GET", `/api/checkout/cards?wallet=${ANA}`)).body.cards).toEqual([
      { card: CARD, session: id, token: FROG, page },
    ]);
  });

  it("refuses a malformed wallet", async () => {
    expect((await call("GET", "/api/checkout/cards?wallet=x")).body.code).toBe("BAD_WALLET");
  });
});

describe("Ana sees her Card's worth in her token", () => {
  it("prices an amount of USDC in the token her checkout was opened for, and refuses a USDC checkout", async () => {
    const asked: [string, bigint][] = [];
    routes = createCheckoutRoutes({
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
    const quote = await call("GET", `/api/checkout/sessions/${frog.id}/deposit-token?amount=31000000`);
    expect(quote.status).toBe(200);
    expect(asked).toEqual([[FROG, 31_000_000n]]);
    const usdc = await openFor(null);
    expect((await call("GET", `/api/checkout/sessions/${usdc.id}/deposit-token?amount=1`)).body.code).toBe(
      "NO_DEPOSIT_TOKEN",
    );
  });
});

it("keeps App checkouts as they were: an App still opens with its key", async () => {
  const reply = await call(
    "POST",
    "/api/checkout/sessions",
    { app: "ben-perps", returnUrl: "https://perps.example/deposit" },
    KEY,
  );
  expect(reply).toMatchObject({ status: 201, body: { session: { app: { id: "ben-perps" } } } });
});
it("a button gets only the published Packs and cannot bind after unpublishing, while a paid session can Keep", async () => {
  let live = true;
  const page = "c".repeat(32);
  routes = createCheckoutRoutes({
    ...depsOf(),
    published: (id) =>
      live && id === page ? { revision: 3, mint: FROG, packs: ["pokemon_25"], owner: BEN } : undefined,
  });
  const launch = () =>
    call("POST", "/api/checkout/sessions", { wallet: ANA, page, source: "button", revision: 3 });
  const first = await launch();
  expect(first.body.session).toMatchObject({ destination: FROG, source: "button", packs: ["pokemon_25"] });
  const id = String(first.body.session.id);
  expect(await reserve(id, "pokemon_25", "a")).toBeUndefined();
  w.purchases.set("a", purchase({ payment: "paid", hold: "used", signature: "Pay", card: delivered }));
  const second = String((await launch()).body.session.id);
  expect(await routes.beforeReserve(second, "pokemon_25", ANA)).toBeUndefined();
  w.purchases.set("b", purchase());
  live = false;
  expect((await routes.bindPurchase(second, "b", true, "pokemon_25"))?.code).toBe("PAGE_CHANGED");
  expect((await launch()).status).toBe(409);
  expect(
    (await call("POST", `/api/checkout/sessions/${id}/keep`, { secret: first.body.secret })).body.session
      .state,
  ).toBe("kept");
});

it("ranks only paid, delivered public token Packs reserved in the past day and shares no private receipt fields", async () => {
  const path = "/api/checkout/discovery";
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
  expect(await call("GET", path)).toEqual({ status: 200, body: { mostOpened: [{ mint: FROG, count: 2 }] } });
  w.now += 86_400_001;
  expect((await call("GET", path)).body).toEqual({ mostOpened: [] });
});

it("refuses a direct reservation that would bypass the mint's current selection", async () => {
  let live = false;
  routes = createCheckoutRoutes({ ...depsOf(), customized: (mint) => live && mint === FROG });
  const direct = await openFor();
  live = true;
  expect((await routes.beforeReserve(direct.id, "pokemon_25", ANA))?.code).toBe("PAGE_CHANGED");
  expect((await call("POST", "/api/checkout/sessions", { wallet: ANA, destination: FROG })).status).toBe(409);
});

it("pauses new reservations during a page store outage and still permits Keep", async () => {
  const paid = await openFor();
  await reserve(paid.id, "pokemon_25", "a");
  w.purchases.set("a", purchase({ payment: "paid", hold: "used", signature: "Pay", card: delivered }));
  const pending = await openFor();
  routes = createCheckoutRoutes({ ...depsOf(), pagesUnavailable: true });
  expect((await call("POST", "/api/checkout/sessions", { wallet: ANA, destination: FROG })).status).toBe(503);
  expect((await routes.beforeReserve(pending.id, "pokemon_25", ANA))?.status).toBe(503);
  expect(
    (await call("POST", `/api/checkout/sessions/${paid.id}/keep`, { secret: paid.secret })).body.session
      .state,
  ).toBe("kept");
});

it("a public checkout cannot request financing or a Split even with a valid mint", async () => {
  for (const action of ["borrow", "ripAgain", "split"]) {
    expect(
      (await call("POST", "/api/checkout/sessions", { destination: FROG, wallet: ANA, action })).status,
    ).toBe(400);
  }
});

it("a reserved payment finishes through reset and the same receipt survives Keep", async () => {
  let live = true;
  const page = "a".repeat(32);
  routes = createCheckoutRoutes({
    ...depsOf(),
    published: () => (live ? { revision: 4, mint: FROG, packs: ["pokemon_25"], owner: BEN } : undefined),
  });
  const { body } = await call("POST", "/api/checkout/sessions", {
    wallet: ANA,
    page,
    source: "page",
    revision: 4,
  });
  const id = String(body.session.id);
  expect(await reserve(id, "pokemon_25", "reserved")).toBeUndefined();
  w.purchases.set("reserved", purchase({ payment: "accepted", hold: "used", signature: "Pay" }));
  live = false;
  expect((await read(id)).state).toBe("opened");
  w.purchases.set("reserved", purchase({ payment: "paid", hold: "used", signature: "Pay", card: delivered }));
  expect(await read(id)).toMatchObject({ state: "revealed", card: delivered });
  await call("POST", `/api/checkout/sessions/${id}/keep`, { secret: body.secret });
  expect(await read(id)).toMatchObject({ state: "kept", pack: { signature: "Pay" }, card: delivered });
});

it("recovers a paid button Purchase after a signed edit and reset, crediting only the original report", async () => {
  const creator = fixture();
  const wallet = address(ana);
  const { id: page } = await (await creator.act({ action: "publish", draft })).json();
  w.now = creator.now;
  w.onSale = draft.packs;
  routes = createCheckoutRoutes({
    ...depsOf(),
    store: creator.store,
    customized: (mint) => !!creator.service.current(mint),
    published: (id) => {
      const current = creator.service.published(id);
      const owner = creator.service.ownerOf(id);
      if (current && owner)
        return { revision: current.revision, mint: current.draft.mint, packs: current.draft.packs, owner };
    },
  });
  const open = () => call("POST", "/api/checkout/sessions", { wallet, page, source: "button", revision: 1 });
  const start = await open();
  expect(start.status).toBe(201);
  const id = String(start.body.session.id);
  expect(await reserve(id, "pokemon_25", "p1", { wallet })).toBeUndefined();
  const paid = purchase({ wallet, payment: "paid", hold: "used", signature: "Pay1" });
  w.purchases.set("p1", paid);
  expect(await read(id)).toMatchObject({ state: "paid", wallet, source: "button" });

  const edit = { action: "publish", id: page, revision: 1, draft: { ...draft, title: "River Club" } };
  expect((await creator.act(edit)).status).toBe(200);
  expect((await open()).status).toBe(409);
  expect((await creator.act({ action: "unpublish", id: page, revision: 2 })).status).toBe(200);
  expect((await routes.beforeReserve(id, "pokemon_25", wallet))?.code).toBe("PAGE_CHANGED");
  const replacement = await creator.act({ action: "publish", draft });
  expect(replacement.status).toBe(200);
  const next = await replacement.json();
  expect(next.id).not.toBe(page);
  const recover = { action: "recover", id };
  expect((await creator.act(recover)).status).toBe(403);
  const { secret } = await (await creator.act(recover, ana)).json();
  w.purchases.set("p1", { ...paid, card: delivered, delivered: true });
  creator.delivered.add("p1");
  expect(await read(id)).toMatchObject({ state: "revealed", card: delivered });
  const path = `/api/checkout/sessions/${id}/sold`;
  const proof = sale({
    signers: [CC_PAYER, wallet],
    instructions: [{ program: CORE, accounts: [CARD, wallet] }],
    usdcChange: { [wallet]: 31_000_000n, [CC_PAYER]: -31_000_000n },
    blockTime: w.now / 1000 + 60,
  });
  w.sales.set(SALE_1, proof);
  expect((await call("POST", path, { signature: SALE_1, secret: start.body.secret })).body.code).toBe(
    "WRONG_SECRET",
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await call("POST", path, { signature: SALE_1, secret });
    expect(result.body.session).toMatchObject({
      state: "sold",
      wallet,
      destination: draft.mint,
      source: "button",
      pack: { price: "25000000", signature: "Pay1" },
      sale: { signature: SALE_1, amount: "31000000" },
    });
  }
  const report = { action: "report", id: page, from: "2026-12-12", to: "2026-12-12" };
  expect((await creator.act(report, ana)).status).toBe(403);
  const { rows } = await (await creator.act(report)).json();
  expect(rows[0]).toMatchObject({ packs: 1, buyers: 1, volume: "25000000", sales: "31000000", converted: 0 });
  expect(rows[1]).toMatchObject({ packs: 0 });
  expect(rows[2]).toMatchObject({ packs: 1, sales: "31000000" });
  const other = await (await creator.act({ ...report, id: next.id })).json();
  expect(other.rows[0]).toMatchObject({ packs: 0, sales: "0", volume: "0" });
});

it.each(["token", "usdc"])(
  "persists the %s choice through a pending sale and never reprices it",
  async (sellFor) => {
    const { id, secret } = await revealed();
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1, secret, sellFor });
    routes = createCheckoutRoutes({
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
    routes = createCheckoutRoutes(depsOf());
    expect(await read(id)).toEqual(settled);
  },
);

it("keeps the verified sale during an outage and stores the first later token price across restarts", async () => {
  const { id, secret } = await revealed();
  w.sales.set(SALE_1, sale());
  routes = createCheckoutRoutes({
    ...depsOf(),
    depositQuote: () => async () => {
      throw new Error("offline");
    },
  });
  const reply = await call("POST", `/api/checkout/sessions/${id}/sold`, {
    signature: SALE_1,
    secret,
    sellFor: "token",
  });
  expect(reply.body.session).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
  expect(reply.body.session.rehearsedSwap).toBeUndefined();
  expect(reply.body.session.rehearsalPending).toBe(true);
  expect(await read(id)).toEqual(reply.body.session);
  expect((await call("GET", `/api/checkout/sessions?wallet=${ANA}`)).body.sessions).toContainEqual(
    reply.body.session,
  );
  let quotes = 0;
  routes = createCheckoutRoutes({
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
  expect(await read(id)).toEqual(reply.body.session);
  expect(quotes).toBe(1);
  const resolved = await read(id);
  expect(resolved.rehearsalPending).toBeUndefined();
  expect(resolved.rehearsedSwap).toEqual({ mint: FROG, amount: "31000000", decimals: 6, rehearsed: true });
  expect(await read(id)).toEqual(resolved);
  expect(quotes).toBe(2);
  routes = createCheckoutRoutes(depsOf());
  expect(await read(id)).toEqual(resolved);
});
