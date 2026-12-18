import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { type CheckoutApp, registerApp } from "@/server/checkout/apps";
import { createCheckoutRoutes } from "@/server/checkout/routes";
import { openCheckoutStore } from "@/server/checkout/store";
import {
  ANA,
  BEN,
  CARD,
  CC_PAYER,
  CORE,
  casino,
  delivered,
  FROG,
  KEY,
  OTHER_KEY,
  perps,
  publicWorld,
  purchase,
  reserveFor,
  SALE_1,
  SALE_USDC,
  sale,
  unsignedFor,
  VALID_UNTIL,
} from "./helpers/checkout";
import { address, ana, draft, fixture } from "./helpers/tokenCreator";
import { newPlayer, signAs } from "./support/packs";

let world: ReturnType<typeof publicWorld>;
let w: typeof world.w;
let registry: CheckoutApp[];
let dir: string;
const depsOf = () => ({ ...world.depsOf(), apps: () => registry });
let routes: ReturnType<typeof createCheckoutRoutes>;
beforeEach(() => {
  world = publicWorld();
  ({ dir, w } = world);
  registry = [perps, casino];
  routes = createCheckoutRoutes(depsOf());
});
const BASE = "https://kasor.test";
type Answer = {
  approvalId?: string;
  code?: string;
  transaction: string;
  secret?: string;
  session: { id: string; [key: string]: unknown };
  sessions: unknown[];
  receipt: Record<string, unknown>;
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
  const answer = (await response.json()) as Answer;
  expect(answer).not.toHaveProperty("outcome");
  return { status: response.status, body: answer };
};

const openFor = async (destination: string | null = FROG, wallet = ANA) => {
  const reply = await call("POST", "/api/checkout/sessions", { destination, wallet, source: "direct" });
  expect(reply.status).toBe(201);
  return { id: reply.body.session.id as string, secret: reply.body.secret as string };
};

const reserve = reserveFor(
  () => routes,
  () => w,
);
const revealed = async (destination: string | null = FROG) => {
  const opened = await openFor(destination);
  await reserve(opened.id, "pokemon_25", "p1");
  w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1", card: delivered }));
  return opened;
};
const read = async (id: string) => (await call("GET", `/api/checkout/sessions/${id}`)).body.session;

describe("opening a public checkout", () => {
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
it("keeps the Card only with the secret Ana was handed", async () => {
  const { id, secret } = await revealed();
  expect(await call("POST", `/api/checkout/sessions/${id}/keep`, {})).toMatchObject({
    status: 401,
    body: { code: "WRONG_SECRET" },
  });
  expect(await call("POST", `/api/checkout/sessions/${id}/keep`, { secret: "0".repeat(64) })).toMatchObject({
    status: 401,
  });
  expect(await call("POST", `/api/checkout/sessions/${id}/keep`, { secret })).toMatchObject({
    status: 200,
    body: { session: { state: "kept", card: delivered } },
  });
});

it("takes a sale only with the secret: anyone can find Ana's checkout by her wallet", async () => {
  const { id } = await revealed();
  const ben = await call("POST", `/api/checkout/sessions/${id}/sold`, { signature: SALE_1 });
  expect(ben).toMatchObject({ status: 401, body: { code: "WRONG_SECRET" } });
  expect(await read(id)).not.toHaveProperty("salePending");
});

it("answers no App route for Ana's checkout", async () => {
  const { id } = await revealed();
  for (const [method, path] of [
    ["GET", "result"],
    ["GET", `waiting?wallet=${ANA}`],
    ["POST", "claim"],
    ["POST", "continue"],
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
it("keeps App checkouts as they were: an App still opens with its key", async () => {
  const reply = await call(
    "POST",
    "/api/checkout/sessions",
    { app: "ben-perps", returnUrl: "https://perps.example/deposit" },
    KEY,
  );
  expect(reply).toMatchObject({ status: 201, body: { session: { app: { id: "ben-perps" } } } });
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
      if (current)
        return { revision: current.revision, mint: current.draft.mint, packs: current.draft.packs };
    },
    owedOwner: (id) => creator.service.owedOwner(id),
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

  it("mainnet refuses a registered App but opens a public token checkout", async () => {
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
      buybackPayers: [CC_PAYER],
      packsOnSale: async () => ["onepiece_25"],
    });
    const reply = await mainnet.handle(
      new Request(`${BASE}/api/checkout/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ app: "ben-perps", returnUrl: "https://perps.example/deposit" }),
      }),
    );
    expect(reply.status).toBe(404);
    const token = await mainnet.handle(
      new Request(`${BASE}/api/checkout/sessions`, {
        method: "POST",
        body: JSON.stringify({ destination: FROG, wallet: ANA }),
      }),
    );
    expect(token.status).toBe(201);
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
it("refuses a wrong key, and hides another app's session", async () => {
  const id = await open();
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

it("opens a session for its own customer with its key, and reads its reference back", async () => {
  const reply = await call(
    "POST",
    "/api/checkout/sessions",
    { app: "ben-perps", returnUrl: "https://perps.example/deposit", reference: "ana-account-17" },
    KEY,
  );
  expect(reply.status).toBe(201);
  const result = await call("GET", `/api/checkout/sessions/${reply.body.session.id}/result`, undefined, KEY);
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

const paidRip = async (app: string, purchaseId: string) => {
  const id = await open(app);
  await reserve(id, "pokemon_25", purchaseId);
  w.purchases.set(
    purchaseId,
    purchase({
      payment: "paid",
      hold: "used",
      signature: `Pay-${purchaseId}`,
      card: delivered,
      delivered: true,
    }),
  );
};
const rips = (key = KEY, app = "ben-perps") => call("GET", `/api/checkout/rips?app=${app}`, undefined, key);
it("returns no App share for a paid Pack without delivery", async () => {
  const id = await open("ben-perps");
  expect(await reserve(id, "pokemon_25", "p1")).toBeUndefined();
  w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay-p1", delivered: false }));
  expect(await rips()).toMatchObject({ status: 200, body: { app: "ben-perps", rips: [], share: "0" } });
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

it("requires the session secret on every public change, including a sale after Keep", async () => {
  const { id, secret } = await revealed();
  const root = `/api/checkout/sessions/${id}`;
  for (const action of ["keep", "keep-usdc", "sold", "sell-quote", "sell", "swap-quote", "swap"]) {
    for (const wrong of [undefined, "0".repeat(64)]) {
      expect(
        await call("POST", `${root}/${action}`, {
          secret: wrong,
          signature: SALE_1,
          signedTransaction: "AQ==",
        }),
      ).toMatchObject({ status: 401, body: { code: "WRONG_SECRET" } });
    }
  }
  expect((await call("POST", `${root}/keep`, { secret })).status).toBe(200);
  expect((await call("POST", `${root}/sold`, { signature: SALE_1 })).status).toBe(401);
});

it("parses JSON, signed bytes, signatures, paths and methods before dispatch", async () => {
  const root = "/api/checkout/sessions";
  for (const [body, status] of [
    ["{", 400],
    ["[]", 400],
    ["x".repeat(8193), 413],
  ] as const) {
    const response = await routes.handle(new Request(BASE + root, { method: "POST", body }));
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect((await call("POST", "/api/checkout/cards")).status).toBe(405);
  expect((await call("GET", `${root}/bad/extra/path`)).status).toBe(404);
  for (const action of ["sell", "swap", "sold"])
    expect(await call("POST", `${root}/bad/${action}`, {})).toMatchObject({
      status: 400,
      body: { code: "BAD_REQUEST" },
    });
});

it("maps pending, refused and settled sales and includes the receipt on a repeated claim", async () => {
  const id = await open();
  const root = `/api/checkout/sessions/${id}`;
  await reserve(id, "pokemon_25", "one");
  w.purchases.set("one", purchase({ payment: "paid", card: delivered }));
  const sold = () => call("POST", `${root}/sold`, { signature: SALE_1 });
  w.sales.set(SALE_1, sale({ failed: true }));
  expect(await sold()).toMatchObject({ status: 400, body: { code: "SALE_FAILED" } });
  w.sales.clear();
  expect(await sold()).toMatchObject({ status: 202, body: { code: "SALE_PENDING" } });
  expect(await call("POST", `${root}/keep`)).toMatchObject({ status: 409, body: { code: "SALE_PENDING" } });
  w.sales.set(SALE_1, sale());
  expect(await call("GET", root)).toMatchObject({ status: 200, body: { session: { state: "sold" } } });
  const claim = (key: string) => call("POST", `${root}/claim`, {}, key);
  expect((await claim(OTHER_KEY)).status).toBe(401);
  expect((await claim(KEY)).status).toBe(200);
  expect(await claim(KEY)).toMatchObject({
    status: 409,
    body: { code: "ALREADY_CLAIMED", receipt: { state: "sold" } },
  });
});

it.each([
  ["POST", "", 20],
  ["POST", "/missing/keep", 60],
  ["GET", "/missing", 240],
] as const)("limits %s sessions%s to %i per minute", async (method, path, count) => {
  const ask = () => call(method, `/api/checkout/sessions${path}`);
  for (let i = 0; i < count; i++) expect((await ask()).status).toBe(404);
  expect(await ask()).toMatchObject({ status: 429, body: { code: "TOO_MANY" } });
  w.now += 60000;
  expect((await ask()).status).toBe(404);
});

it.each(["sell", "swap", "sold"])("checks the secret before malformed %s fields", async (action) => {
  const { id, secret } = await revealed();
  const path = `/api/checkout/sessions/${id}/${action}`;
  const bad = { signature: "!", signedTransaction: 42 };
  expect(await call("POST", path, { ...bad, secret: "0".repeat(64) })).toMatchObject({
    status: 401,
    body: { code: "WRONG_SECRET" },
  });
  expect(await call("POST", path, { ...bad, secret })).toMatchObject({
    status: 400,
    body: { code: "BAD_REQUEST" },
  });
});

it.each([
  ["POST", "unknown"],
  ["PUT", "keep"],
])("rejects %s %s before reading the body", async (method, action) => {
  const request = new Request(`${BASE}/api/checkout/sessions/${(await revealed()).id}/${action}`, {
    method,
    body: "{",
  });
  expect((await routes.handle(request)).status).toBe(404);
  expect(request.bodyUsed).toBe(false);
});

async function deliver(id: string, wallet = ANA) {
  expect(await reserve(id, "pokemon_25", id, { wallet })).toBeUndefined();
  w.purchases.set(id, purchase({ wallet, payment: "paid", card: delivered, delivered: true }));
  expect(await read(id)).toMatchObject({ state: "revealed" });
}

it("refuses a claim during rehearsal", async () => {
  registry = [{ ...perps, depositToken: FROG }];
  const id = await open();
  await deliver(id);
  const root = `/api/checkout/sessions/${id}`;
  w.sales.set(SALE_1, sale());
  expect(await call("POST", `${root}/sold`, { signature: SALE_1 })).toMatchObject({
    status: 200,
    body: { session: { rehearsalPending: true } },
  });
  expect(await call("POST", `${root}/claim`, {}, KEY)).toMatchObject({
    status: 409,
    body: { code: "SWAP_PENDING" },
  });
});

it.each(["sell", "swap"])(
  "accepts the signed %s and reports a finalized combined sale on repeat",
  async (action) => {
    const player = await newPlayer();
    const wallet = player.address;
    w.height = VALID_UNTIL - 100n;
    const issue = async () => ({
      transaction: Buffer.from(unsignedFor(player), "base64"),
      validUntil: VALID_UNTIL,
      outAmount: 41000n,
      minOut: 40000n,
      impact: 0.004,
      feeLamports: 12500,
    });
    routes = createCheckoutRoutes({
      ...depsOf(),
      swaps: {
        balance: async () => SALE_USDC,
        issue,
        issueSale: async () => ({ ...(await issue()), sale: SALE_USDC, quoteExpiresAt: w.now / 1000 + 300 }),
        send: async () => {},
      },
      readSwap: async () => ({
        failed: false,
        signers: [wallet],
        usdcChange: 0n,
        received: 41200n,
        decimals: 6,
        blockTime: w.now / 1000 + 60,
        slot: 700n,
      }),
    });
    const { id, secret } = await openFor(FROG, wallet);
    await deliver(id, wallet);
    const root = `/api/checkout/sessions/${id}`;
    const proof = { instructions: [{ program: CORE, accounts: [CARD, wallet] }] };
    if (action === "swap") {
      w.sales.set(
        SALE_1,
        sale({
          ...proof,
          signers: [CC_PAYER, wallet],
          usdcChange: { [wallet]: SALE_USDC, [CC_PAYER]: -SALE_USDC },
        }),
      );
      expect((await call("POST", `${root}/sold`, { secret, signature: SALE_1 })).status).toBe(200);
    }
    const quote = await call("POST", `${root}/${action}-quote`, { secret });
    expect(quote.status).toBe(200);
    const signedTransaction = await signAs(player, quote.body.transaction);
    const submit = () =>
      call("POST", `${root}/${action}`, { secret, approvalId: quote.body.approvalId, signedTransaction });
    const sent = await submit();
    expect(sent).toMatchObject({
      status: 202,
      body: { code: action === "swap" ? "SWAP_SENT" : "SALE_SENT" },
    });
    if (action === "swap") return;
    const signature = String(sent.body.session.salePending);
    w.attempts.set(signature, "landed");
    w.sales.set(signature, sale({ ...proof, signers: [wallet], usdcChange: { [CC_PAYER]: -SALE_USDC } }));
    expect(await submit()).toMatchObject({
      status: 200,
      body: { session: { state: "sold", sale: { signature } } },
    });
  },
);

const price = async (mint: string, usdc: bigint) => ({
  mint,
  amount: String(usdc * 2n),
  decimals: 6,
  symbol: "FROG",
  value: "$31",
  verdict: "can-pay" as const,
  reason: "",
  attribution: ATTRIBUTION,
});
it.each([true, false])("keeps the pending sale preference across reopening (token %s)", async (token) => {
  const { id, secret } = await revealed();
  expect(
    await call("POST", `/api/checkout/sessions/${id}/sold`, {
      secret,
      signature: SALE_1,
      ...(token ? { sellFor: "token" } : {}),
    }),
  ).toMatchObject({ status: 202, body: { code: "SALE_PENDING" } });
  const deps = depsOf();
  expect(deps.store.get(id)?.pendingSale?.forToken).toBe(token ? true : undefined);
  w.sales.set(SALE_1, sale());
  routes = createCheckoutRoutes({ ...deps, depositQuote: () => price });
  const sold = await read(id);
  expect(sold.state).toBe("sold");
  expect(sold.rehearsedSwap).toEqual(
    token ? { mint: FROG, amount: "62000000", decimals: 6, rehearsed: true } : undefined,
  );
});

it("opens a page whose own Packs all left the sale with every Pack on sale", async () => {
  routes = createCheckoutRoutes({
    ...depsOf(),
    published: () => ({ mint: FROG, revision: 1, packs: ["retired_25"] }),
  });
  const page = await call("POST", "/api/checkout/sessions", {
    wallet: ANA,
    page: "b".repeat(32),
    revision: 1,
    source: "page",
  });
  expect(page.status).toBe(201);
  expect(page.body.session.packs).toEqual(perps.packs);
});

async function partners(forToken = false) {
  const deps = depsOf();
  let prices = 0;
  routes = createCheckoutRoutes({
    ...deps,
    published: () => ({ mint: FROG, revision: 1, packs: perps.packs }),
    owedOwner: async () => BEN,
    depositQuote: () => async (mint, usdc) => {
      if (++prices === 1) throw Error("price unavailable");
      return price(mint, usdc);
    },
  });
  const app = await open();
  const page = await call("POST", "/api/checkout/sessions", {
    wallet: ANA,
    page: "b".repeat(32),
    revision: 1,
    source: "page",
  });
  expect(page.status).toBe(201);
  const owner = page.body.session.id;
  await deliver(app);
  await deliver(owner);
  w.sales.set(SALE_1, sale());
  const report = (id: string) =>
    call("POST", `/api/checkout/sessions/${id}/sold`, {
      signature: SALE_1,
      ...(id === owner ? { secret: page.body.secret } : {}),
      ...(forToken ? { sellFor: "token" } : {}),
    });
  async function checkRecords(winner: string) {
    const rows = [app, owner].map((id) => deps.store.get(id)).filter((row) => row?.saleSignature);
    expect(rows).toMatchObject([{ id: winner, saleSignature: SALE_1, saleAmount: SALE_USDC }]);
    expect(await routes.record()).toMatchObject([
      { session: app, share: winner === app ? "250000" : "125000" },
    ]);
    expect(await routes.ownerRecord()).toMatchObject([
      {
        session: owner,
        share: winner === owner ? "250000" : "125000",
        saleSignature: winner === owner ? SALE_1 : null,
      },
    ]);
  }
  return { app, owner, report, checkRecords, store: deps.store, prices: () => prices };
}

it.each(["app", "owner"] as const)(
  "refuses reuse of the %s sale by a different revealed checkout",
  async (first) => {
    const pair = await partners();
    const winner = pair[first];
    const second = first === "app" ? pair.owner : pair.app;
    const before = pair.store.get(second);
    expect((await pair.report(winner)).status).toBe(200);
    expect(await pair.report(second)).toMatchObject({ status: 409, body: { code: "SALE_USED" } });
    expect(pair.store.get(second)).toEqual(before);
    await pair.checkRecords(winner);
  },
);

it.each([
  ["app", false],
  ["owner", false],
  ["owner", true],
] as const)("both tabs confirm one %s sale amount (token %s)", async (kind, forToken) => {
  const pair = await partners(forToken);
  const id = pair[kind];
  const reports = await Promise.all([pair.report(id), pair.report(id)]);
  for (const result of [...reports, await pair.report(id)])
    expect(result).toMatchObject({
      status: 200,
      body: { session: { state: "sold", sale: { signature: SALE_1, amount: "31000000" } } },
    });
  if (forToken) {
    expect((await read(id)).rehearsedSwap).toMatchObject({ mint: FROG, amount: "62000000" });
    expect(pair.prices()).toBe(2);
  } else expect(pair.prices()).toBe(0);
  await pair.checkRecords(id);
});

it("refuses to open a devnet checkout on mainnet before quoting or sending and leaves its bytes unchanged", async () => {
  await revealed();
  const file = join(dir, "checkout.sqlite");
  const before = readFileSync(file);
  expect(() => openCheckoutStore({ file, network: "mainnet" })).toThrow(
    new Error("The checkout file holds devnet rows; this server is mainnet"),
  );
  expect(readFileSync(file).equals(before)).toBe(true);
});
