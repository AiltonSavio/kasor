import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { type CheckoutApp, registerApp } from "@/server/checkout/apps";
import {
  type CheckoutPurchase,
  createCheckoutRoutes,
  type SaleRead,
  type SwapRead,
} from "@/server/checkout/routes";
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
const SOL = "So11111111111111111111111111111111111111112";
const SWAP_1 = `${"7".repeat(87)}3`;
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
  swaps: Map<string, SwapRead>;
  ids: number;
  /** Whether this server can read CoinGecko's prices. */
  prices: boolean;
};

let dir: string;
let w: World;
let routes: ReturnType<typeof createCheckoutRoutes>;
let registry: CheckoutApp[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "checkout-"));
  w = { now: T0, purchases: new Map(), sales: new Map(), swaps: new Map(), ids: 0, prices: true };
  registry = [perps, casino];
  const store = openCheckoutStore({ file: join(dir, "checkout.sqlite"), network: "devnet" });
  routes = createCheckoutRoutes({
    network: "devnet",
    apps: () => registry,
    store,
    now: () => w.now,
    newId: () => (++w.ids).toString(16).padStart(32, "0"),
    purchaseOf: async (id) => w.purchases.get(id),
    purchaseWithCard: async () => undefined,
    readSale: async (signature) => w.sales.get(signature),
    readSwap: async (signature) => w.swaps.get(signature),
    depositQuote: () =>
      w.prices
        ? async (mint, usdc) => ({
            mint,
            symbol: "SOL",
            decimals: 9,
            amount: ((usdc * 1000n) / 72n).toString(),
            value: "$31.00",
            verdict: "can-pay" as const,
            reason: "Worth $31.00 at CoinGecko's price.",
            attribution: ATTRIBUTION,
          })
        : undefined,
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

/** A 1x1 PNG, the smallest image a look takes. */
const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9GtQAAAABJRU5ErkJggg==";
/** The same PNG padded to the largest an image may be: 64 KiB. */
const LOGO_BYTES = Buffer.from(LOGO.split(",")[1], "base64");
const padded = (bytes: number) =>
  `data:image/png;base64,${Buffer.concat([LOGO_BYTES, Buffer.alloc(bytes - LOGO_BYTES.length)]).toString("base64")}`;
const LARGEST = padded(64 * 1024);

describe("an App's server sets how its window looks", () => {
  const ask = (look: unknown, extra: Record<string, unknown> = {}) =>
    call(
      "POST",
      "/api/checkout/sessions",
      { app: "ben-perps", returnUrl: "https://perps.example/deposit", look, ...extra },
      KEY,
    );
  const windowOf = async (id: string) => (await call("GET", `/api/checkout/sessions/${id}`)).body.session;

  it("without a look, draws the window as registered: its colours, the rip, the ribbon, no images", async () => {
    const shown = await windowOf(await open());
    expect(shown.app).toMatchObject({ theme: perps.theme });
    expect(shown.look).toEqual({ ribbon: "show", reveal: "rip" });
  });

  it("draws the look the App's server opened the session with, the colours it leaves out as registered", async () => {
    const id = await open("ben-perps", {
      look: {
        colors: { accent: "#9b87ff" },
        packImage: LOGO,
        cardBack: LOGO,
        ribbon: "hide",
        reveal: "review",
      },
    });
    const shown = await windowOf(id);
    expect(shown.app).toMatchObject({ theme: { ...perps.theme, accent: "#9b87ff" } });
    expect(shown.look).toEqual({ ribbon: "hide", reveal: "review", packImage: LOGO, cardBack: LOGO });
  });

  it("refuses a look it cannot draw, saying what the field takes", async () => {
    expect(await ask({ reveal: "fade" })).toMatchObject({
      status: 400,
      body: { code: "BAD_LOOK", error: 'look.reveal must be "rip", "review" or "none", not "fade"' },
    });
    expect(await ask({ packImage: "https://perps.example/logo.png" })).toMatchObject({
      status: 400,
      body: {
        code: "BAD_LOOK",
        error: "look.packImage must be a PNG, WebP or JPEG data URL (data:image/png;base64,...)",
      },
    });
    expect(await ask({ font: "serif" })).toMatchObject({ status: 400, body: { code: "BAD_LOOK" } });
  });

  it("refuses colours that, with the registration's, would hide the words or the Sell button", async () => {
    expect(await ask({ colors: { accent: perps.theme.background } })).toMatchObject({
      status: 400,
      body: {
        code: "BAD_LOOK",
        error:
          "look.colors, with the registration's for those it leaves out: accent against background is 1:1: the Sell button's words need 4.5:1",
      },
    });
    expect(await ask({ colors: { background: "#ffffff" } })).toMatchObject({
      status: 400,
      body: { error: expect.stringMatching(/^look\.colors, .*: text on background is 1:1/) },
    });
    registry = [{ ...perps, theme: { accent: "#777777", background: "#777777", text: "#777777" } }, casino];
    expect((await ask({ colors: {} })).status).toBe(201);
  });

  it("takes two images of the largest size in one request, and refuses a request past 192 KiB", async () => {
    expect((await ask({ packImage: LARGEST, cardBack: LARGEST })).status).toBe(201);
    expect(await ask({ packImage: padded(64 * 1024 + 1) })).toMatchObject({
      status: 400,
      body: { error: "look.packImage is 65537 bytes: at most 65536" },
    });
    expect(await ask({ packImage: LARGEST }, { padding: "x".repeat(192 * 1024) })).toMatchObject({
      status: 413,
      body: { code: "TOO_LARGE" },
    });
  });

  it("keeps a session's look as it was opened when the registration's colours change", async () => {
    const id = await open();
    registry = [{ ...perps, theme: { accent: "#ff5c5c", background: "#ffffff", text: "#111111" } }, casino];
    expect((await windowOf(id)).app).toMatchObject({ theme: perps.theme });
  });

  it("keeps one copy of an image however many sessions are opened with it", async () => {
    for (let i = 0; i < 3; i += 1) await open("ben-perps", { look: { packImage: LOGO, cardBack: LOGO } });
    const db = new DatabaseSync(join(dir, "checkout.sqlite"));
    expect(db.prepare("SELECT COUNT(*) AS n FROM look_images").get()).toEqual({ n: 1 });
    db.close();
  });
});

describe("refusals at opening", () => {
  it("reads a request with no App's key at 8 KiB: only an App's server sends images", async () => {
    const reply = await call("POST", "/api/checkout/sessions", {
      wallet: "x",
      padding: "x".repeat(9 * 1024),
    });
    expect(reply).toMatchObject({ status: 413, body: { code: "TOO_LARGE" } });
  });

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
      purchaseWithCard: async () => undefined,
      readSale: async () => undefined,
      readSwap: async () => undefined,
      depositQuote: () => undefined,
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
  const refused = await routes.beforeReserve(session, packType, purchase.wallet);
  if (refused) return refused;
  w.purchases.set(purchaseId, { ...purchase, payment: "unsigned", packType });
  return routes.bindPurchase(session, purchaseId, true, packType);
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
    expect(await routes.beforeReserve("f".repeat(32), "pokemon_25", ANA)).toMatchObject({
      code: "NOT_FOUND",
    });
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
      ["without a time on chain", sale({ blockTime: null }), "SALE_UNDATED"],
      ["paid by the buyback but not signed by it", sale({ signers: [ANA] }), "SALE_NOT_FROM_BUYBACK"],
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

  it("forgets a reported sale the chain refused, so the Player may keep the Card", async () => {
    const id = await revealedSession();
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    w.sales.set(SALE_1, sale({ failed: true }));
    expect((await call("GET", `/api/checkout/sessions/${id}`)).body.session.salePending).toBeUndefined();
    expect((await call("POST", `/api/checkout/sessions/${id}/keep`, {})).body.session.state).toBe("kept");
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
      depositToken: null,
      swap: null,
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

describe("the fee record", () => {
  const paidRip = async (app: string, purchaseId: string, packType = "pokemon_25", price = 25_000_000n) => {
    const id = await open(app);
    await reserve(id, packType, purchaseId);
    w.purchases.set(purchaseId, paidPurchase({ packType, price, signature: `Pay-${purchaseId}` }));
    return id;
  };
  const rips = (key = KEY, app = "ben-perps") => call("GET", `/api/checkout/rips?app=${app}`, undefined, key);

  it("records each paid rip with its app and the rip's part of its share: $0.125 on a $25 pack, $0.25 on $50", async () => {
    const first = await paidRip("ben-perps", "p1");
    w.now += MINUTE;
    const second = await paidRip("ben-perps", "p2", "pokemon_50", 50_000_000n);
    const { status, body } = await rips();
    expect(status).toBe(200);
    expect(body).toEqual({
      app: "ben-perps",
      rips: [
        {
          app: "ben-perps",
          session: second,
          openedAt: T0 + MINUTE,
          reference: "ana-account-17",
          wallet: ANA,
          pack: "pokemon_50",
          price: "50000000",
          paymentSignature: "Pay-p2",
          packFeeBps: 200,
          packFee: "1000000",
          share: "250000",
          state: "paid",
        },
        {
          app: "ben-perps",
          session: first,
          openedAt: T0,
          reference: "ana-account-17",
          wallet: ANA,
          pack: "pokemon_25",
          price: "25000000",
          paymentSignature: "Pay-p1",
          packFeeBps: 200,
          packFee: "500000",
          share: "125000",
          state: "paid",
        },
      ],
      share: "375000",
      decimals: 6,
    });
  });

  it("leaves out a session whose payment failed and one that never paid", async () => {
    await open();
    const failed = await open();
    await reserve(failed, "pokemon_25", "p1");
    w.purchases.set("p1", paidPurchase({ payment: "failed" }));
    expect((await rips()).body).toMatchObject({ rips: [], share: "0" });
  });

  it("counts a pack a Player came back to finish once, under the session that paid for it", async () => {
    const paid = await paidRip("ben-perps", "p1");
    const later = await open();
    await call("POST", `/api/checkout/sessions/${later}/continue`, { into: paid });
    expect((await rips()).body).toMatchObject({ rips: [{ session: paid }], share: "125000" });
  });

  it("gives each app its own rips only, with its own key", async () => {
    await paidRip("ben-perps", "p1");
    await paidRip("carla-casino", "p2");
    expect((await rips(OTHER_KEY, "carla-casino")).body).toMatchObject({
      app: "carla-casino",
      rips: [{ pack: "pokemon_25" }],
      share: "125000",
    });
    expect(await rips(OTHER_KEY, "ben-perps")).toMatchObject({ status: 401, body: { code: "WRONG_KEY" } });
    expect(await rips("")).toMatchObject({ status: 401, body: { code: "WRONG_KEY" } });
    expect(await rips(KEY, "nobody")).toMatchObject({ status: 401, body: { code: "WRONG_KEY" } });
  });

  it("gives Kasor every app's rips, for paying the shares by hand", async () => {
    await paidRip("ben-perps", "p1");
    await paidRip("carla-casino", "p2", "pokemon_25", 25_000_000n);
    const record = await routes.record();
    expect(record.map((r) => [r.app, r.share])).toEqual([
      ["carla-casino", "125000"],
      ["ben-perps", "125000"],
    ]);
  });
});

describe("the app's deposit token", () => {
  beforeEach(() => {
    registry = [{ ...perps, depositToken: SOL }, casino];
  });

  it("names the app's token to the window, which reads the buyback in it", async () => {
    const id = await open();
    const { body } = await call("GET", `/api/checkout/sessions/${id}`);
    expect(body.session.app).toMatchObject({ id: "ben-perps", depositToken: SOL });
    const quote = await call("GET", `/api/checkout/sessions/${id}/deposit-token?amount=31000000`);
    expect(quote).toMatchObject({
      status: 200,
      body: { quote: { mint: SOL, symbol: "SOL", verdict: "can-pay", amount: "430555555" } },
    });
  });

  it("keeps the token a session opened with, when the app names another later", async () => {
    const id = await open();
    registry = [perps, casino];
    const { session } = (await call("GET", `/api/checkout/sessions/${id}`)).body;
    expect(session.app).toMatchObject({ depositToken: SOL });
  });

  it("answers PRICES_OFF on a server with no CoinGecko key, and NO_DEPOSIT_TOKEN for an app that names none", async () => {
    const id = await open();
    w.prices = false;
    expect(await call("GET", `/api/checkout/sessions/${id}/deposit-token?amount=31000000`)).toMatchObject({
      status: 503,
      body: { code: "PRICES_OFF" },
    });
    w.prices = true;
    const casinoSession = await open("carla-casino");
    expect(await call("GET", `/api/checkout/sessions/${casinoSession}/deposit-token?amount=1`)).toMatchObject(
      {
        status: 409,
        body: { code: "NO_DEPOSIT_TOKEN" },
      },
    );
    expect(await call("GET", `/api/checkout/sessions/${id}/deposit-token?amount=lots`)).toMatchObject({
      status: 400,
    });
  });

  it("refuses a registry entry whose deposit token is USDC or not an address", () => {
    const { keyHash: _, ...entry } = perps;
    expect(() =>
      registerApp([], { ...entry, depositToken: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }),
    ).toThrow(/depositToken is USDC/);
    expect(() => registerApp([], { ...entry, depositToken: "not-a-mint" })).toThrow(/depositToken/);
  });
});

describe("swapping the sale into the deposit token", () => {
  beforeEach(() => {
    registry = [{ ...perps, depositToken: SOL }, casino];
  });

  const soldSession = async () => {
    const id = await revealedSession();
    w.sales.set(SALE_1, sale());
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    return id;
  };
  const swap = (over: Partial<SwapRead> = {}): SwapRead => ({
    failed: false,
    signers: [ANA],
    usdcChange: -31_000_000n,
    received: 429_000_000n,
    decimals: 9,
    blockTime: T0 / 1000 + 90,
    ...over,
  });
  const report = (id: string, signature = SWAP_1) =>
    call("POST", `/api/checkout/sessions/${id}/swapped`, { signature });

  it("records Ana's swap of the sale's USDC into SOL, and the receipt carries what she received", async () => {
    const id = await soldSession();
    w.swaps.set(SWAP_1, swap());
    const answer = await report(id);
    expect(answer).toMatchObject({
      status: 200,
      body: { session: { state: "sold", swap: { signature: SWAP_1, mint: SOL, amount: "429000000" } } },
    });
    const receipt = (await call("GET", `/api/checkout/sessions/${id}/result`, undefined, KEY)).body.receipt;
    expect(receipt).toMatchObject({
      depositToken: SOL,
      sale: { amount: "31000000" },
      swap: { signature: SWAP_1, mint: SOL, amount: "429000000", decimals: 9 },
    });
    expect((await report(id)).status).toBe(200);
  });

  it("refuses a swap that is not Ana's, failed, spent other than the whole sale, paid her nothing or has no time", async () => {
    const id = await soldSession();
    const cases: [Partial<SwapRead>, string][] = [
      [{ signers: [BEN] }, "SWAP_NOT_THIS_WALLET"],
      [{ failed: true }, "SWAP_FAILED"],
      [{ usdcChange: 0n }, "SWAP_NOT_THE_SALE"],
      [{ usdcChange: -31_000_001n }, "SWAP_NOT_THE_SALE"],
      [{ usdcChange: -1_000_000n }, "SWAP_NOT_THE_SALE"],
      [{ blockTime: null }, "SWAP_UNDATED"],
      [{ received: 0n }, "SWAP_PAID_NOTHING"],
      [{ blockTime: T0 / 1000 - 600 }, "SWAP_BEFORE_SALE"],
    ];
    for (const [over, code] of cases) {
      w.swaps.set(SWAP_1, swap(over));
      expect(await report(id)).toMatchObject({ status: 400, body: { code } });
    }
    expect((await call("GET", `/api/checkout/sessions/${id}`)).body.session.swap).toBeUndefined();
  });

  it("places a swap after the sale by slot when the sale's slot is known", async () => {
    const id = await revealedSession();
    w.sales.set(SALE_1, sale({ slot: 500n }));
    await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
    w.swaps.set(SWAP_1, swap({ slot: 500n }));
    expect(await report(id)).toMatchObject({ status: 400, body: { code: "SWAP_BEFORE_SALE" } });
    w.swaps.set(SWAP_1, swap({ slot: 501n }));
    expect(await report(id)).toMatchObject({ status: 200 });
  });

  it("refuses as a swap a transaction that is another checkout's sale", async () => {
    const id = await soldSession();
    const other = await revealedSession("ben-perps", "p2");
    w.sales.set(SALE_2, sale());
    await call("POST", `/api/checkout/sessions/${other}/sold`, { signature: SALE_2 });
    w.swaps.set(SALE_2, swap());
    expect(await report(id, SALE_2)).toMatchObject({ status: 409, body: { code: "SWAP_USED" } });
  });

  it("keeps an amount above the largest signed 64-bit integer, as a token's base units can be", async () => {
    const id = await soldSession();
    const huge = 2n ** 64n - 1n;
    w.swaps.set(SWAP_1, swap({ received: huge }));
    expect(await report(id)).toMatchObject({ status: 200 });
    const receipt = (await call("GET", `/api/checkout/sessions/${id}/result`, undefined, KEY)).body.receipt;
    expect(receipt).toMatchObject({ swap: { amount: huge.toString() } });
  });

  it("answers pending while the chain lacks the swap, and records nothing", async () => {
    const id = await soldSession();
    expect(await report(id)).toMatchObject({ status: 202, body: { code: "SWAP_PENDING" } });
    expect((await call("GET", `/api/checkout/sessions/${id}`)).body.session.swap).toBeUndefined();
  });

  it("refuses a swap before the sale, and in an app that names no deposit token", async () => {
    const id = await revealedSession();
    w.swaps.set(SWAP_1, swap());
    expect(await report(id)).toMatchObject({ status: 409, body: { code: "NOT_SOLD" } });
    const casinoSession = await revealedSession("carla-casino", "p2");
    w.sales.set(SALE_2, sale());
    await call("POST", `/api/checkout/sessions/${casinoSession}/sold`, { signature: SALE_2 });
    expect(await report(casinoSession)).toMatchObject({ status: 409, body: { code: "NO_DEPOSIT_TOKEN" } });
  });

  it("counts one swap for one session, and a session's swap once", async () => {
    const first = await soldSession();
    w.swaps.set(SWAP_1, swap());
    await report(first);
    const other = `${"8".repeat(87)}4`;
    w.swaps.set(other, swap());
    expect(await report(first, other)).toMatchObject({ status: 409, body: { code: "SWAPPED" } });
  });
});

describe("a checkout file from before the deposit token and the fee record", () => {
  it("opens a version 1 file, keeps its sessions and records Pack Fees from then on", async () => {
    const file = join(dir, "v1.sqlite");
    const v1 = new DatabaseSync(file);
    v1.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, network TEXT NOT NULL, app TEXT NOT NULL, reference TEXT, return_url TEXT NOT NULL,
        packs TEXT NOT NULL, always_sell INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        purchase_id TEXT, ended TEXT CHECK (ended IN ('sold','kept','abandoned')), ended_at INTEGER,
        sale_signature TEXT UNIQUE, sale_amount INTEGER, pending_sale TEXT, continued_in TEXT, claimed_at INTEGER
      );
      CREATE UNIQUE INDEX one_session_per_purchase ON sessions (purchase_id) WHERE purchase_id IS NOT NULL;
      CREATE INDEX sessions_by_app ON sessions (app, created_at);
      INSERT INTO sessions (id, network, app, return_url, packs, always_sell, created_at, updated_at, purchase_id)
        VALUES ('${"a".repeat(32)}', 'devnet', 'ben-perps', 'https://perps.example/deposit', '["pokemon_25"]', 0,
        ${T0}, ${T0}, 'old');
      PRAGMA user_version = 1;
    `);
    v1.close();
    const store = openCheckoutStore({ file, network: "devnet" });
    expect(store.get("a".repeat(32))).toMatchObject({
      purchaseId: "old",
      packFeeBps: null,
      depositToken: null,
      swap: null,
    });
    expect(store.withPurchase("ben-perps")).toHaveLength(1);
    const older = createCheckoutRoutes({
      network: "devnet",
      apps: () => registry,
      store,
      now: () => w.now,
      newId: () => "",
      purchaseOf: async () =>
        paidPurchase({ packType: "pokemon_25", price: 25_000_000n, signature: "Pay-old" }),
      purchaseWithCard: async () => undefined,
      readSale: async () => undefined,
      readSwap: async () => undefined,
      depositQuote: () => undefined,
      buybackPayers: [CC_PAYER],
    });
    // The share is recorded from the fee record on: a rip bound before it carries no Pack Fee rate and owes nothing.
    expect(await older.record("ben-perps")).toEqual([]);
    store.close();
  });
});
it("keeps the real USDC and a separate sale-time deposit on the claimed receipt", async () => {
  registry = [{ ...perps, depositToken: SOL }, casino];
  const id = await revealedSession();
  w.sales.set(SALE_1, sale());
  const result = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
  const rehearsedSwap = { rehearsed: true, mint: SOL, amount: "430555555", decimals: 9 };
  expect(result.body.session.rehearsedSwap).toEqual(rehearsedSwap);
  w.prices = false;
  expect((await call("POST", `/api/checkout/sessions/${id}/claim`, {}, KEY)).body.receipt).toMatchObject({
    sale: { amount: "31000000" },
    swap: null,
    rehearsedSwap,
    deposit: { mint: SOL, amount: "430555555", decimals: 9 },
  });
});

it("holds the App claim until the sale has a token amount, including after a pending sale", async () => {
  registry = [{ ...perps, depositToken: SOL }, casino];
  const id = await revealedSession();
  const path = `/api/checkout/sessions/${id}`;
  await call("POST", `${path}/sold`, { signature: SALE_1 });
  w.prices = false;
  w.sales.set(SALE_1, sale());
  const pending = (await call("GET", path)).body.session;
  expect(pending).toMatchObject({
    state: "sold",
    sale: { amount: "31000000", signature: SALE_1 },
    rehearsalPending: true,
  });
  expect(await call("POST", `${path}/claim`, {}, KEY)).toMatchObject({
    status: 409,
    body: { code: "SWAP_PENDING" },
  });
  w.prices = true;
  const priced = (await call("GET", path)).body.session;
  expect(priced.rehearsalPending).toBeUndefined();
  expect(priced.rehearsedSwap).toMatchObject({ mint: SOL, amount: "430555555", rehearsed: true });
  w.prices = false;
  expect(await call("POST", `${path}/claim`, {}, KEY)).toMatchObject({
    status: 200,
    body: { receipt: { deposit: { mint: SOL, amount: "430555555" }, swap: null } },
  });
});
