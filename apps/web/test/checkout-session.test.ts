import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CheckoutApp, registerApp } from "@/server/checkout/apps";
import { type CheckoutPurchase, createCheckoutRoutes, type SaleRead } from "@/server/checkout/routes";
import { openCheckoutStore } from "@/server/checkout/store";

const T0 = 1_800_000_000_000;
const KEY = "ck_test_7f3a9c1e5b2d4f6a8c0e1b3d5f7a9c1e";
const OTHER_KEY = "ck_test_00000000000000000000000000000000";
const ANA = "8xAnA1111111111111111111111111111111111111";
const BEN = "9xBen2222222222222222222222222222222222222";
const CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const BASE = "https://kasor.test";
const SALE_1 = `${"5".repeat(87)}1`;
const SALE_2 = `${"6".repeat(87)}2`;
/** Collector Crypt's devnet buyback payer, which co-signs every sale and pays its USDC. */
const CC_PAYER = "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv";
const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const MINUTE = 60_000;

const perps: CheckoutApp = {
  id: "ben-perps",
  name: "Ben's Perps",
  returnUrls: ["https://perps.example/deposit"],
  theme: { accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" },
  packs: ["pokemon_25", "pokemon_50"],
  alwaysSell: false,
  keyHash: createHash("sha256").update(KEY).digest("hex"),
};
const casino: CheckoutApp = {
  ...perps,
  id: "carla-casino",
  name: "Carla's Casino",
  returnUrls: ["https://casino.example/"],
  packs: ["pokemon_25"],
  alwaysSell: true,
  keyHash: createHash("sha256").update(OTHER_KEY).digest("hex"),
};

type World = {
  now: number;
  purchases: Map<string, CheckoutPurchase>;
  sales: Map<string, SaleRead>;
  ids: number;
};

let dir: string;
let w: World;
let routes: ReturnType<typeof createCheckoutRoutes>;
let registry: CheckoutApp[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "checkout-"));
  w = { now: T0, purchases: new Map(), sales: new Map(), ids: 0 };
  registry = [perps, casino];
  const store = openCheckoutStore({ file: join(dir, "checkout.sqlite"), network: "devnet" });
  routes = createCheckoutRoutes({
    network: "devnet",
    apps: () => registry,
    store,
    now: () => w.now,
    newId: () => (++w.ids).toString(16).padStart(32, "0"),
    purchaseOf: async (id) => w.purchases.get(id),
    readSale: async (signature) => w.sales.get(signature),
    buybackPayers: [CC_PAYER],
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Answer = {
  code?: string;
  session: { id: string; state: string; [field: string]: unknown };
  receipt: Record<string, unknown>;
  waiting: unknown[];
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

const open = async (app = "ben-perps", extra: Record<string, unknown> = {}) => {
  const reply = await call(
    "POST",
    "/api/checkout/sessions",
    {
      app,
      returnUrl: app === "ben-perps" ? "https://perps.example/deposit" : "https://casino.example/",
      reference: "ana-account-17",
      ...extra,
    },
    app === "ben-perps" ? KEY : OTHER_KEY,
  );
  expect(reply.status).toBe(201);
  return reply.body.session.id as string;
};

describe("opening a checkout session", () => {
  it("opens for a registered app, and the window reads its name, colours and packs", async () => {
    const id = await open();
    const { status, body } = await call("GET", `/api/checkout/sessions/${id}`);
    expect(status).toBe(200);
    expect(body.session).toMatchObject({
      id,
      state: "opened",
      app: { id: "ben-perps", name: "Ben's Perps", theme: perps.theme },
      packs: ["pokemon_25", "pokemon_50"],
      alwaysSell: false,
      returnUrl: "https://perps.example/deposit",
    });
    expect(body.session.reference).toBeUndefined();
  });
});

describe("registering an app by hand", () => {
  it("gives a key that opens the app's sessions, and a new key retires the old one", async () => {
    const { keyHash: _, ...entry } = perps;
    const first = registerApp(registry, entry);
    registry = first.registry;
    const body = { app: "ben-perps", returnUrl: "https://perps.example/deposit" };
    expect((await call("POST", "/api/checkout/sessions", body, first.key)).status).toBe(201);
    expect((await call("POST", "/api/checkout/sessions", body, KEY)).body.code).toBe("WRONG_KEY");

    registry = registerApp(registry, entry).registry;
    expect((await call("POST", "/api/checkout/sessions", body, first.key)).body.code).toBe("WRONG_KEY");
    expect(registry.map((app) => app.id)).toEqual(["carla-casino", "ben-perps"]);
  });

  it("refuses an entry the server could not load", () => {
    const { keyHash: _, ...entry } = perps;
    expect(() => registerApp(registry, { ...entry, returnUrls: ["http://perps.example/deposit"] })).toThrow(
      /returnUrls must be https/,
    );
  });
});

describe("refusals at opening", () => {
  it("refuses an app nobody registered", async () => {
    const reply = await call("POST", "/api/checkout/sessions", {
      app: "mallory-dex",
      returnUrl: "https://perps.example/deposit",
    });
    expect(reply).toMatchObject({ status: 404, body: { code: "UNKNOWN_APP" } });
  });

  it("refuses an open without the app's key: a browser alone cannot start a session", async () => {
    const body = { app: "ben-perps", returnUrl: "https://perps.example/deposit" };
    expect(await call("POST", "/api/checkout/sessions", body)).toMatchObject({
      status: 401,
      body: { code: "WRONG_KEY" },
    });
    expect(await call("POST", "/api/checkout/sessions", body, OTHER_KEY)).toMatchObject({
      status: 401,
      body: { code: "WRONG_KEY" },
    });
  });

  it("opens nothing on a network where no sale can be checked: no buyback payer is known there", async () => {
    const mainnet = createCheckoutRoutes({
      network: "mainnet",
      apps: () => registry,
      store: openCheckoutStore({ file: join(dir, "mainnet.sqlite"), network: "mainnet" }),
      now: () => w.now,
      newId: () => "f".repeat(32),
      purchaseOf: async () => undefined,
      readSale: async () => undefined,
      buybackPayers: [],
    });
    const reply = await mainnet.handle(
      new Request(`${BASE}/api/checkout/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ app: "ben-perps", returnUrl: "https://perps.example/deposit" }),
      }),
    );
    expect(reply.status).toBe(503);
    expect(await reply.json()).toMatchObject({ code: "CHECKOUT_OFF" });
  });

  it("refuses a return address the app did not register, even on the app's own host", async () => {
    for (const returnUrl of [
      "https://evil.example/deposit",
      "https://perps.example/other",
      "http://perps.example/deposit",
      "javascript:alert(1)",
    ]) {
      const reply = await call("POST", "/api/checkout/sessions", { app: "ben-perps", returnUrl }, KEY);
      expect(reply, returnUrl).toMatchObject({ status: 400, body: { code: "RETURN_NOT_ALLOWED" } });
    }
  });

  it("takes a registered return address with the app's own query", async () => {
    const reply = await call(
      "POST",
      "/api/checkout/sessions",
      {
        app: "ben-perps",
        returnUrl: "https://perps.example/deposit?tab=funds",
      },
      KEY,
    );
    expect(reply.status).toBe(201);
  });
});

const paidPurchase = (over: Partial<CheckoutPurchase> = {}): CheckoutPurchase => ({
  wallet: ANA,
  packType: "pokemon_25",
  price: 25_000_000n,
  payment: "paid",
  signature: "PaySig111",
  card: null,
  ...over,
});
const delivered = { address: CARD, name: "Pikachu PSA 9", imageUrl: "https://img.test/p.png" };

/** What the pack route does around Kasor's own reservation when the rip comes from a checkout window. */
const reserve = async (session: string, packType: string, purchaseId: string, purchase = paidPurchase()) => {
  const refused = await routes.beforeReserve(session, packType);
  if (refused) return refused;
  w.purchases.set(purchaseId, { ...purchase, payment: "unsigned", packType });
  return routes.bindPurchase(session, purchaseId);
};

describe("paying for the pack", () => {
  it("binds the purchase the window reserved, and reads paid, then revealed, from the purchase record", async () => {
    const id = await open();
    expect(await reserve(id, "pokemon_25", "p1")).toBeUndefined();
    expect((await call("GET", `/api/checkout/sessions/${id}`)).body.session.state).toBe("opened");

    w.purchases.set("p1", paidPurchase());
    const paid = (await call("GET", `/api/checkout/sessions/${id}`)).body.session;
    expect(paid).toMatchObject({
      state: "paid",
      wallet: ANA,
      pack: { code: "pokemon_25", price: "25000000", signature: "PaySig111" },
    });

    w.purchases.set("p1", paidPurchase({ card: delivered }));
    const revealed = (await call("GET", `/api/checkout/sessions/${id}`)).body.session;
    expect(revealed).toMatchObject({ state: "revealed", card: delivered });
  });

  it("refuses a pack the app does not offer", async () => {
    const id = await open();
    expect(await reserve(id, "pokemon_1000", "p1")).toMatchObject({ code: "PACK_NOT_OFFERED" });
  });

  it("refuses a second pack in a session whose first was paid, but takes one after a payment that failed", async () => {
    const id = await open();
    await reserve(id, "pokemon_25", "p1");
    w.purchases.set("p1", paidPurchase({ payment: "failed" }));
    expect(await reserve(id, "pokemon_50", "p2")).toBeUndefined();
    w.purchases.set("p2", paidPurchase({ packType: "pokemon_50" }));
    expect(await reserve(id, "pokemon_25", "p3")).toMatchObject({ code: "SESSION_PAID" });
  });

  it("refuses a second pack while the first payment is on its way", async () => {
    const id = await open();
    await reserve(id, "pokemon_25", "p1");
    w.purchases.set("p1", paidPurchase({ payment: "accepted" }));
    expect(await reserve(id, "pokemon_25", "p2")).toMatchObject({ code: "SESSION_PAYING" });
  });

  it("refuses an unknown session", async () => {
    expect(await routes.beforeReserve("f".repeat(32), "pokemon_25")).toMatchObject({ code: "NOT_FOUND" });
  });
});

const sale = (over: Partial<SaleRead> = {}): SaleRead => ({
  failed: false,
  signers: [CC_PAYER, ANA],
  instructions: [{ program: CORE, accounts: [CARD, "Collection1", CC_PAYER, ANA, "CcVault1"] }],
  usdcChange: { [ANA]: 31_000_000n, [CC_PAYER]: -31_000_000n },
  blockTime: T0 / 1000 + 60,
  ...over,
});

const revealedSession = async (app = "ben-perps", purchaseId = "p1", wallet = ANA) => {
  const id = await open(app);
  await reserve(id, "pokemon_25", purchaseId, paidPurchase({ wallet }));
  w.purchases.set(purchaseId, paidPurchase({ card: delivered, wallet }));
  return id;
};
const stateOf = async (id: string) => (await call("GET", `/api/checkout/sessions/${id}`)).body.session.state;

describe("selling the Card", () => {
  it("ends sold for the USDC Collector Crypt paid the Player, read from the chain", async () => {
    const id = await revealedSession();
    w.sales.set(SALE_1, sale());
    const reply = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    expect(reply.status).toBe(200);
    expect(reply.body.session).toMatchObject({
      state: "sold",
      sale: { signature: SALE_1, amount: "31000000" },
    });
  });

  it("refuses a sale it cannot accept", async () => {
    const cases: [string, SaleRead, string][] = [
      ["failed", sale({ failed: true }), "SALE_FAILED"],
      [
        "another Card",
        sale({ instructions: [{ program: CORE, accounts: ["OtherCard1", ANA] }] }),
        "SALE_NOT_THIS_CARD",
      ],
      [
        "not a Card program",
        sale({ instructions: [{ program: "Memo1", accounts: [CARD] }] }),
        "SALE_NOT_THIS_CARD",
      ],
      ["signed by Ben", sale({ signers: [CC_PAYER, BEN] }), "SALE_NOT_THIS_WALLET"],
      ["paid nothing", sale({ usdcChange: { [ANA]: 0n } }), "SALE_PAID_NOTHING"],
      [
        "topped up by Ben",
        sale({
          signers: [CC_PAYER, ANA, BEN],
          usdcChange: { [ANA]: 90_000_000n, [CC_PAYER]: -31_000_000n, [BEN]: -59_000_000n },
        }),
        "SALE_NOT_FROM_BUYBACK",
      ],
      ["before the session", sale({ blockTime: T0 / 1000 - 3600 }), "SALE_BEFORE_SESSION"],
    ];
    const id = await revealedSession();
    for (const [what, read, code] of cases) {
      w.sales.set(SALE_1, read);
      const reply = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
      expect(reply.body.code, what).toBe(code);
      expect(reply.status, what).toBe(400);
    }
    expect(await stateOf(id)).toBe("revealed");
  });

  it("refuses a sale before the Card is revealed", async () => {
    const id = await open();
    w.sales.set(SALE_1, sale());
    const reply = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    expect(reply).toMatchObject({ status: 409, body: { code: "NOT_REVEALED" } });
  });

  it("holds a sale the chain does not have yet, and ends sold on a later read once it lands", async () => {
    const id = await revealedSession();
    const early = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    expect(early).toMatchObject({
      status: 202,
      body: { code: "SALE_PENDING", session: { state: "revealed" } },
    });
    expect((await call("POST", `/api/checkout/sessions/${id}/keep`, {})).body.code).toBe("SALE_PENDING");

    w.sales.set(SALE_1, sale());
    expect((await call("GET", `/api/checkout/sessions/${id}`)).body.session).toMatchObject({
      state: "sold",
      sale: { signature: SALE_1, amount: "31000000" },
    });
  });

  it("counts one sale for one session only", async () => {
    const first = await revealedSession("ben-perps", "p1");
    const second = await revealedSession("ben-perps", "p2");
    w.sales.set(SALE_1, sale());
    expect((await call("POST", `/api/checkout/sessions/${first}/sold`, { signature: SALE_1 })).status).toBe(
      200,
    );
    const again = await call("POST", `/api/checkout/sessions/${second}/sold`, { signature: SALE_1 });
    expect(again).toMatchObject({ status: 409, body: { code: "SALE_USED" } });
  });

  it("answers the same sale twice for the same session without changing it", async () => {
    const id = await revealedSession();
    w.sales.set(SALE_1, sale());
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    const again = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    expect(again).toMatchObject({ status: 200, body: { session: { state: "sold" } } });
  });
});

describe("keeping the Card", () => {
  it("ends kept, with nothing to deposit", async () => {
    const id = await revealedSession();
    const reply = await call("POST", `/api/checkout/sessions/${id}/keep`, {});
    expect(reply).toMatchObject({ status: 200, body: { session: { state: "kept", card: delivered } } });
    expect(reply.body.session.sale).toBeUndefined();
  });

  it("is not offered by an app that always sells", async () => {
    const id = await revealedSession("carla-casino");
    expect(await call("POST", `/api/checkout/sessions/${id}/keep`, {})).toMatchObject({
      status: 409,
      body: { code: "KEEP_NOT_OFFERED" },
    });
  });

  it("cannot follow a sale, and a sale cannot follow it", async () => {
    const sold = await revealedSession("ben-perps", "p1");
    w.sales.set(SALE_1, sale());
    await call("POST", `/api/checkout/sessions/${sold}/sold`, { signature: SALE_1 });
    expect((await call("POST", `/api/checkout/sessions/${sold}/keep`, {})).body.code).toBe("SESSION_ENDED");

    const kept = await revealedSession("ben-perps", "p2");
    await call("POST", `/api/checkout/sessions/${kept}/keep`, {});
    w.sales.set(SALE_2, sale());
    expect((await call("POST", `/api/checkout/sessions/${kept}/sold`, { signature: SALE_2 })).body.code).toBe(
      "SESSION_ENDED",
    );
  });
});

describe("a session left behind", () => {
  it("reads abandoned once nothing was paid for 30 minutes, and paid if the payment lands after all", async () => {
    const id = await open();
    await reserve(id, "pokemon_25", "p1");
    w.now += 29 * MINUTE;
    expect(await stateOf(id)).toBe("opened");
    w.now += 2 * MINUTE;
    expect(await stateOf(id)).toBe("abandoned");
    w.purchases.set("p1", paidPurchase());
    expect(await stateOf(id)).toBe("paid");
  });

  it("never reads abandoned while a paid pack waits", async () => {
    const id = await revealedSession();
    w.now += 3 * 86_400_000;
    expect(await stateOf(id)).toBe("revealed");
  });

  it("offers a returning Player the pack they paid for, which they finish in its own session", async () => {
    const earlier = await revealedSession();
    const later = await open();
    const waiting = await call("GET", `/api/checkout/sessions/${later}/waiting?wallet=${ANA}`);
    expect(waiting).toMatchObject({
      status: 200,
      body: { waiting: [{ id: earlier, state: "revealed", card: delivered }] },
    });
    expect((await call("GET", `/api/checkout/sessions/${later}/waiting?wallet=${BEN}`)).body.waiting).toEqual(
      [],
    );

    const moved = await call("POST", `/api/checkout/sessions/${later}/continue`, { into: earlier });
    expect(moved).toMatchObject({
      status: 200,
      body: { session: { state: "abandoned", continuedIn: earlier } },
    });

    w.sales.set(SALE_1, sale());
    const sold = await call("POST", `/api/checkout/sessions/${earlier}/sold`, { signature: SALE_1 });
    expect(sold.body.session).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
    const result = await call("GET", `/api/checkout/sessions/${earlier}/result`, undefined, KEY);
    expect(result.body.receipt).toMatchObject({ reference: "ana-account-17", state: "sold" });
  });

  it("does not offer another app's pack, or move a session into one that is not waiting", async () => {
    const casinoPack = await revealedSession("carla-casino", "p1");
    const later = await open();
    expect((await call("GET", `/api/checkout/sessions/${later}/waiting?wallet=${ANA}`)).body.waiting).toEqual(
      [],
    );
    expect(
      await call("POST", `/api/checkout/sessions/${later}/continue`, { into: casinoPack }),
    ).toMatchObject({
      status: 409,
      body: { code: "NOT_WAITING" },
    });
    const unpaid = await open();
    expect((await call("POST", `/api/checkout/sessions/${later}/continue`, { into: unpaid })).body.code).toBe(
      "NOT_WAITING",
    );
  });
});

describe("the app's server reads the result with its key", () => {
  const soldSession = async () => {
    const id = await revealedSession();
    w.sales.set(SALE_1, sale());
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    return id;
  };

  it("gets a receipt with what was paid, what the Card sold for and the signatures", async () => {
    const id = await soldSession();
    const { status, body } = await call("GET", `/api/checkout/sessions/${id}/result`, undefined, KEY);
    expect(status).toBe(200);
    expect(body.receipt).toEqual({
      version: 1,
      id,
      app: "ben-perps",
      network: "devnet",
      reference: "ana-account-17",
      state: "sold",
      wallet: ANA,
      openedAt: T0,
      endedAt: T0,
      payment: {
        pack: "pokemon_25",
        amount: "25000000",
        decimals: 6,
        mint: expect.any(String),
        signature: "PaySig111",
      },
      card: delivered,
      sale: { amount: "31000000", decimals: 6, mint: expect.any(String), signature: SALE_1 },
      claimedAt: null,
    });
  });

  it("refuses a wrong key, and hides another app's session", async () => {
    const id = await soldSession();
    expect(await call("GET", `/api/checkout/sessions/${id}/result`, undefined, "ck_wrong")).toMatchObject({
      status: 401,
      body: { code: "WRONG_KEY" },
    });
    expect(await call("GET", `/api/checkout/sessions/${id}/result`)).toMatchObject({ status: 401 });
    expect(await call("GET", `/api/checkout/sessions/${id}/result`, undefined, OTHER_KEY)).toMatchObject({
      status: 401,
      body: { code: "WRONG_KEY" },
    });
  });

  it("claims a sold session once; a second claim is refused and carries the receipt it already gave", async () => {
    const id = await soldSession();
    w.now += MINUTE;
    const first = await call("POST", `/api/checkout/sessions/${id}/claim`, {}, KEY);
    expect(first).toMatchObject({
      status: 200,
      body: { receipt: { state: "sold", claimedAt: T0 + MINUTE } },
    });
    const second = await call("POST", `/api/checkout/sessions/${id}/claim`, {}, KEY);
    expect(second).toMatchObject({
      status: 409,
      body: { code: "ALREADY_CLAIMED", receipt: { sale: { amount: "31000000" }, claimedAt: T0 + MINUTE } },
    });
  });

  it("refuses to claim a session that was not sold", async () => {
    const kept = await revealedSession();
    await call("POST", `/api/checkout/sessions/${kept}/keep`, {});
    expect(await call("POST", `/api/checkout/sessions/${kept}/claim`, {}, KEY)).toMatchObject({
      status: 409,
      body: { code: "NOT_SOLD", receipt: { state: "kept" } },
    });
  });

  it("opens a session for its own customer with its key, and reads its reference back", async () => {
    const reply = await call(
      "POST",
      "/api/checkout/sessions",
      { app: "ben-perps", returnUrl: "https://perps.example/deposit", reference: "ana-account-17" },
      KEY,
    );
    expect(reply.status).toBe(201);
    const result = await call(
      "GET",
      `/api/checkout/sessions/${reply.body.session.id}/result`,
      undefined,
      KEY,
    );
    expect(result.body.receipt).toMatchObject({
      state: "opened",
      reference: "ana-account-17",
    });
    const wrong = await call(
      "POST",
      "/api/checkout/sessions",
      { app: "ben-perps", returnUrl: "https://perps.example/deposit" },
      OTHER_KEY,
    );
    expect(wrong).toMatchObject({ status: 401, body: { code: "WRONG_KEY" } });
  });
});

describe("the purchase record's word", () => {
  it("reads revealed once the Card is delivered, even before the payment's proof is final", async () => {
    const id = await open();
    await reserve(id, "pokemon_25", "p1");
    w.purchases.set("p1", paidPurchase({ payment: "accepted", card: delivered }));
    expect(await stateOf(id)).toBe("revealed");
  });
});
