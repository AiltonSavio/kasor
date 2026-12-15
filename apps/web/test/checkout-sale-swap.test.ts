import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  appendTransactionMessageInstruction,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SaleSwapUnfit } from "@/lib/saleSwap";
import { SwapRefused } from "@/lib/tokenSwap";
import {
  type CheckoutPurchase,
  type CheckoutSwaps,
  createCheckoutRoutes,
  type SaleRead,
  type SwapRead,
} from "@/server/checkout/routes";
import { openCheckoutStore } from "@/server/checkout/store";
import type { SwapAttempt } from "@/server/checkout/swapAttempt";
import { MEMO, newPlayer, signAs } from "./support/packs";

// Ana pulled a Pikachu from a FROG Pack. One approval sells it to Collector Crypt for 31 USDC and swaps that into
// FROG: Kasor builds the transaction, she alone signs it, Kasor sends it and settles it from the finalized chain.
const T0 = 1_800_000_000_000;
const FROG = "FroG333333333333333333333333333333333333pump";
const CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const CC_PAYER = "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv";
const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const BASE = "https://kasor.test";
const BLOCKHASH = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash;
const VALID_UNTIL = 1_000n;
const SALE_USDC = 31_000_000n;
const QUOTE_EXPIRES = T0 / 1000 + 300;

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

function unsignedFor(payer: KeyPairSigner, words: string): string {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer.address, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: BLOCKHASH, lastValidBlockHeight: VALID_UNTIL },
        m,
      ),
    (m) =>
      appendTransactionMessageInstruction({ programAddress: MEMO, data: new TextEncoder().encode(words) }, m),
  );
  return base64(new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))));
}

type World = {
  purchases: Map<string, CheckoutPurchase>;
  sales: Map<string, SaleRead>;
  swaps: Map<string, SwapRead | "invalid">;
  attempts: Map<string, SwapAttempt>;
  refused?: boolean;
  /** What building the sale-with-swap throws, when it does. */
  unbuildable?: Error;
  /** The newest Purchase that delivered the Card. */
  newest?: string;
  time: number;
  height: bigint;
  sent: string[];
  built: { wallet: string; card: string; mint: string }[];
  swapsIssued: number;
  ids: number;
};

let dir: string;
let w: World;
let ana: KeyPairSigner;
let ben: KeyPairSigner;
let routes: ReturnType<typeof createCheckoutRoutes>;

const swaps = (): CheckoutSwaps => ({
  balance: async () => SALE_USDC,
  issue: async () => {
    w.swapsIssued++;
    return {
      transaction: Buffer.from(unsignedFor(ana, `swap ${w.swapsIssued}`), "base64"),
      validUntil: VALID_UNTIL,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      feeLamports: 12500,
    };
  },
  issueSale: async (input) => {
    if (w.unbuildable) throw w.unbuildable;
    w.built.push(input);
    return {
      transaction: Buffer.from(unsignedFor(ana, `sale and swap ${w.built.length}`), "base64"),
      validUntil: VALID_UNTIL,
      sale: SALE_USDC,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      feeLamports: 15000,
      quoteExpiresAt: QUOTE_EXPIRES,
    };
  },
  send: async (bytes) => {
    w.sent.push(base64(bytes));
  },
});

const routesWith = (options: { swaps?: CheckoutSwaps; file?: string } = { swaps: swaps() }) =>
  createCheckoutRoutes({
    network: "devnet",
    apps: () => [],
    store: openCheckoutStore({ file: join(dir, options.file ?? "checkout.sqlite"), network: "devnet" }),
    now: () => w.time,
    newId: () => (++w.ids).toString(16).padStart(32, "0"),
    purchaseOf: async (id) => w.purchases.get(id),
    purchaseWithCard: async () => w.newest,
    readSale: async (signature) => w.sales.get(signature),
    readSwap: async (signature) => w.swaps.get(signature),
    depositQuote: () => undefined,
    buybackPayers: [CC_PAYER],
    packsOnSale: async () => ["pokemon_25"],
    tokenRefused: async () => w.refused === true,
    swaps: options.swaps,
    chain: {
      attempt: async (signature) => w.attempts.get(signature) ?? "unknown",
      blockHeight: async () => w.height,
    },
  });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "checkout-sale-swap-"));
  w = {
    purchases: new Map(),
    sales: new Map(),
    swaps: new Map(),
    attempts: new Map(),
    time: T0,
    height: 900n,
    sent: [],
    built: [],
    swapsIssued: 0,
    ids: 0,
  };
  ana = await newPlayer();
  ben = await newPlayer();
  routes = routesWith();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Answer = {
  code?: string;
  secret?: string;
  transaction?: string;
  quote?: Record<string, string | number>;
  session: Record<string, unknown>;
};
const call = async (method: "GET" | "POST", path: string, body?: unknown, on = routes) => {
  const response = await on.handle(
    new Request(`${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: response.status, body: (await response.json()) as Answer };
};
const post = (id: string, action: string, body: Record<string, unknown>) =>
  call("POST", `/api/checkout/sessions/${id}/${action}`, body);
const read = async (id: string) => (await call("GET", `/api/checkout/sessions/${id}`)).body.session;

/** Ana's checkout with her Pikachu revealed and still in her wallet. */
async function revealed(destination: string | null = FROG) {
  const wallet = ana.address;
  const opened = await call("POST", "/api/checkout/sessions", { destination, wallet });
  const id = opened.body.session.id as string;
  const secret = opened.body.secret as string;
  expect(await routes.beforeReserve(id, "pokemon_25", wallet)).toBeUndefined();
  const paid: CheckoutPurchase = {
    wallet,
    packType: "pokemon_25",
    price: 25_000_000n,
    payment: "unsigned",
    hold: "live",
    signature: null,
    card: null,
  };
  w.purchases.set(`p-${id}`, paid);
  expect(await routes.bindPurchase(id, `p-${id}`, true, "pokemon_25")).toBeUndefined();
  w.purchases.set(`p-${id}`, {
    ...paid,
    payment: "paid",
    hold: "used",
    card: { address: CARD, name: "Pikachu", imageUrl: null },
  });
  return { id, secret };
}

const sellQuote = (id: string, secret?: string) => post(id, "sell-quote", { secret });
const sell = (id: string, secret: string, signedTransaction: string) =>
  post(id, "sell", { secret, signedTransaction });

/** Ana's signed sale-with-swap, kept and sent: its signature. */
async function sent(id: string, secret: string) {
  const signed = await signAs(ana, (await sellQuote(id, secret)).body.transaction as string);
  const reply = await sell(id, secret, signed);
  expect(reply).toMatchObject({ status: 202, body: { code: "SALE_SENT" } });
  return { signature: reply.body.session.salePending as string, signed };
}

/** The finalized transaction as the chain shows it: the Card to the vault, 31 USDC from the buyback, FROG to Ana. */
function landed(signature: string, sale: Partial<SaleRead> = {}, swap: Partial<SwapRead> = {}) {
  w.attempts.set(signature, "landed");
  w.sales.set(signature, {
    failed: false,
    signers: [ana.address],
    instructions: [{ program: CORE, accounts: [CARD, ana.address] }],
    usdcChange: { [CC_PAYER]: -SALE_USDC, "jupiter-pool": SALE_USDC },
    blockTime: T0 / 1000 + 60,
    slot: 700n,
    ...sale,
  });
  w.swaps.set(signature, {
    failed: false,
    signers: [ana.address],
    usdcChange: 0n,
    received: 41_200n,
    decimals: 6,
    blockTime: T0 / 1000 + 60,
    slot: 700n,
    ...swap,
  });
}

describe("Kasor builds the sale and its swap as one transaction", () => {
  it("builds it for Ana's Card and token, and hands it to her to sign with its terms", async () => {
    const { id, secret } = await revealed();
    const reply = await sellQuote(id, secret);
    expect(reply.status).toBe(200);
    expect(w.built).toEqual([{ wallet: ana.address, card: CARD, mint: FROG }]);
    expect(reply.body.quote).toEqual({
      inAmount: "31000000",
      outAmount: "41000",
      minOut: "40000",
      validUntil: "1000",
      impact: 0.004,
      feeLamports: 15000,
      validForSecs: 40,
    });
    // Nothing is sold by asking.
    expect(reply.body.session).toMatchObject({ state: "revealed" });
    expect(reply.body.session).not.toHaveProperty("salePending");
  });

  it("builds nothing without the secret, for a USDC checkout, before the reveal or after the sale", async () => {
    const { id, secret } = await revealed();
    expect((await sellQuote(id)).body.code).toBe("WRONG_SECRET");
    expect((await sellQuote(id, "0".repeat(64))).body.code).toBe("WRONG_SECRET");
    const usdc = await revealed(null);
    expect((await sellQuote(usdc.id, usdc.secret)).body.code).toBe("NO_DEPOSIT_TOKEN");
    const { signature } = await sent(id, secret);
    landed(signature);
    expect(await read(id)).toMatchObject({ state: "sold" });
    expect((await sellQuote(id, secret)).body.code).toBe("SESSION_ENDED");
    expect(w.built).toHaveLength(1);
  });

  it("answers SALE_SWAP_UNFIT when the two do not share a transaction, or where swaps do not run", async () => {
    const { id, secret } = await revealed();
    w.unbuildable = new SaleSwapUnfit();
    expect(await sellQuote(id, secret)).toMatchObject({ status: 409, body: { code: "SALE_SWAP_UNFIT" } });
    routes = routesWith({ swaps: { ...swaps(), issueSale: undefined }, file: "no-builder.sqlite" });
    const other = await revealed();
    expect((await sellQuote(other.id, other.secret)).body.code).toBe("SALE_SWAP_UNFIT");
    routes = routesWith({ file: "no-swaps.sqlite" });
    const off = await revealed();
    expect((await sellQuote(off.id, off.secret)).body.code).toBe("SALE_SWAP_UNFIT");
  });

  it("says so when no swap can be built now, which is not the same as not fitting", async () => {
    const { id, secret } = await revealed();
    w.unbuildable = new SwapRefused("No route can take this sale right now.");
    expect(await sellQuote(id, secret)).toMatchObject({
      status: 503,
      body: { code: "NO_SWAP", error: "No route can take this sale right now." },
    });
  });

  it("builds none into a token its creator still controls", async () => {
    const { id, secret } = await revealed();
    w.refused = true;
    expect((await sellQuote(id, secret)).body.code).toBe("TOKEN_NOT_SOLD_INTO");
    expect(w.built).toEqual([]);
  });

  it("builds none for a kept Card that was sold and pulled again in a newer checkout", async () => {
    const { id, secret } = await revealed();
    expect((await post(id, "keep", { secret })).body.session).toMatchObject({ state: "kept" });
    w.newest = "p-newer";
    expect((await sellQuote(id, secret)).body.code).toBe("SESSION_ENDED");
    w.newest = `p-${id}`;
    expect((await sellQuote(id, secret)).status).toBe(200);
  });
});

describe("Kasor sends only the transaction it built, signed by Ana", () => {
  it("keeps it before sending it, and answers the same bytes again with the same pending sale", async () => {
    const { id, secret } = await revealed();
    const issued = (await sellQuote(id, secret)).body.transaction as string;
    expect((await sell(id, secret, await signAs(ana, unsignedFor(ana, "another")))).body.code).toBe(
      "SALE_NOT_ISSUED",
    );
    expect((await sell(id, secret, await signAs(ben, unsignedFor(ben, "ben")))).body.code).toBe("NOT_SIGNED");
    expect((await sell(id, secret, issued)).body.code).toBe("NOT_SIGNED");
    expect(w.sent).toEqual([]);
    const signed = await signAs(ana, issued);
    const reply = await sell(id, secret, signed);
    expect(reply).toMatchObject({ status: 202, body: { session: { state: "revealed" } } });
    expect(reply.body.session.salePending).toEqual(expect.any(String));
    expect(reply.body.session).not.toHaveProperty("swapPending");
    expect(w.sent).toEqual([signed]);
    // Asked again: the same pending sale. Only the same bytes ever go out, and nothing new is built.
    expect((await sell(id, secret, signed)).status).toBe(202);
    expect(new Set(w.sent)).toEqual(new Set([signed]));
    expect(w.built).toHaveLength(1);
  });

  it("refuses it past its block height, past the minute, and once Collector Crypt's Quote has run out", async () => {
    for (const late of [
      () => (w.height = VALID_UNTIL + 1n),
      () => (w.time += 60_000),
      () => (w.time = QUOTE_EXPIRES * 1000),
    ]) {
      w.time = T0;
      w.height = 900n;
      routes = routesWith({ swaps: swaps(), file: `late-${w.ids}.sqlite` });
      const { id, secret } = await revealed();
      const signed = await signAs(ana, (await sellQuote(id, secret)).body.transaction as string);
      late();
      expect((await sell(id, secret, signed)).body.code).toBe("SWAP_EXPIRED");
    }
    expect(w.sent).toEqual([]);
  });

  it("refuses a plain swap's route the sale's bytes, and the sale's route a plain swap's", async () => {
    const { id, secret } = await revealed();
    const signed = await signAs(ana, (await sellQuote(id, secret)).body.transaction as string);
    expect((await post(id, "swap", { secret, signedTransaction: signed })).body.code).toBe("NOT_SOLD");
    expect(w.sent).toEqual([]);
  });

  it("holds off Keep, a reported sale and a second quote while it is on its way", async () => {
    const { id, secret } = await revealed();
    await sent(id, secret);
    expect((await post(id, "keep", { secret })).body.code).toBe("SALE_PENDING");
    expect((await post(id, "sold", { secret, signature: "5".repeat(64), sellFor: "usdc" })).body.code).toBe(
      "SALE_PENDING",
    );
    expect((await sellQuote(id, secret)).body.code).toBe("SALE_PENDING");
  });

  it("drops the built transaction when Ana keeps the Card: its signature no longer sells it", async () => {
    const { id, secret } = await revealed();
    const signed = await signAs(ana, (await sellQuote(id, secret)).body.transaction as string);
    expect((await post(id, "keep", { secret })).body.session).toMatchObject({ state: "kept" });
    expect((await sell(id, secret, signed)).body.code).toBe("SALE_NOT_ISSUED");
    expect(w.sent).toEqual([]);
  });
});

describe("settling the one transaction from the finalized chain", () => {
  it("ends the checkout sold and swapped by the one signature", async () => {
    const { id, secret } = await revealed();
    const { signature, signed } = await sent(id, secret);
    landed(signature);
    const after = await read(id);
    expect(after).toMatchObject({
      state: "sold",
      sale: { signature, amount: "31000000" },
      swap: { signature, mint: FROG, amount: "41200", decimals: 6 },
    });
    expect(after).not.toHaveProperty("salePending");
    const sends = w.sent.length;
    // Asked again with the same bytes: the sold checkout, nothing sent.
    expect(await sell(id, secret, signed)).toMatchObject({
      status: 200,
      body: { session: { state: "sold" } },
    });
    expect(w.sent).toHaveLength(sends);
    // No second swap of a sale that was swapped inside its own transaction.
    expect((await post(id, "swap-quote", { secret })).body.code).toBe("SWAPPED");
  });

  it("lets no other checkout claim the same transaction as its sale", async () => {
    const { id, secret } = await revealed();
    const { signature } = await sent(id, secret);
    landed(signature);
    await read(id);
    const other = await revealed();
    expect((await post(other.id, "sold", { secret: other.secret, signature })).body.code).toBe("SALE_USED");
  });

  it("sends the same bytes again while the chain has not decided", async () => {
    const { id, secret } = await revealed();
    const { signature, signed } = await sent(id, secret);
    expect(await read(id)).toMatchObject({ state: "revealed", salePending: signature });
    expect(w.sent).toEqual([signed, signed]);
  });

  it.each(["refused", "expired"] as const)(
    "forgets one the chain %s: Ana still holds the Card and can choose again",
    async (outcome) => {
      const { id, secret } = await revealed();
      const { signature } = await sent(id, secret);
      w.attempts.set(signature, outcome);
      const after = await read(id);
      expect(after).toMatchObject({ state: "revealed" });
      expect(after).not.toHaveProperty("salePending");
      expect((await sellQuote(id, secret)).status).toBe(200);
      expect((await post(id, "keep", { secret })).body.session).toMatchObject({ state: "kept" });
    },
  );

  it("treats a finalized failure as nothing having happened", async () => {
    const { id, secret } = await revealed();
    const { signature } = await sent(id, secret);
    landed(signature, { failed: true }, { failed: true });
    const after = await read(id);
    expect(after).toMatchObject({ state: "revealed" });
    expect(after).not.toHaveProperty("salePending");
    expect(after).not.toHaveProperty("swapUnverified");
  });

  it("waits while the finalized transaction cannot be read yet", async () => {
    const { id, secret } = await revealed();
    const { signature } = await sent(id, secret);
    w.attempts.set(signature, "landed");
    expect(await read(id)).toMatchObject({ state: "revealed", salePending: signature });
  });

  it("holds one that landed but cannot be proven, and lets the Card go no other way", async () => {
    const cases: [string, Partial<SaleRead>, Partial<SwapRead> | "invalid"][] = [
      ["not signed by Ana", { signers: [CC_PAYER] }, {}],
      ["moves another Card", { instructions: [{ program: CORE, accounts: ["other", ana.address] }] }, {}],
      ["the buyback paid less", { usdcChange: { [CC_PAYER]: -SALE_USDC + 1n } }, {}],
      ["paid by a stranger", { usdcChange: { stranger: -SALE_USDC } }, {}],
      ["spent Ana's own USDC too", {}, { usdcChange: -5_000_000n }],
      ["left USDC unswapped", {}, { usdcChange: 1n }],
      ["paid less than the least", {}, { received: 39_999n }],
      ["inconsistent balances", {}, "invalid"],
    ];
    for (const [what, sale, swap] of cases) {
      routes = routesWith({ swaps: swaps(), file: `${what.replaceAll(" ", "-")}.sqlite` });
      const { id, secret } = await revealed();
      const { signature } = await sent(id, secret);
      landed(signature, sale, swap === "invalid" ? {} : swap);
      if (swap === "invalid") w.swaps.set(signature, "invalid");
      const after = await read(id);
      expect(after, what).toMatchObject({ state: "revealed", swapUnverified: true });
      expect(after, what).not.toHaveProperty("sale");
      expect((await sellQuote(id, secret)).body.code, what).toBe("SWAP_UNVERIFIED");
      expect((await post(id, "keep", { secret })).body.code, what).toBe("SWAP_UNVERIFIED");
      expect(
        (await post(id, "sold", { secret, signature: "7".repeat(64), sellFor: "usdc" })).body.code,
        what,
      ).toBe("SWAP_UNVERIFIED");
    }
  });

  it("recovers an unanswered send across a restart", async () => {
    const { id, secret } = await revealed();
    const { signature } = await sent(id, secret);
    routes = routesWith();
    landed(signature);
    expect(await read(id)).toMatchObject({ state: "sold", swap: { signature } });
  });
});

describe("the two-approval sale still runs beside it", () => {
  it("sells by Collector Crypt's own transaction after a built one was left unsigned", async () => {
    const { id, secret } = await revealed();
    await sellQuote(id, secret);
    const signature = "3".repeat(64);
    w.sales.set(signature, {
      failed: false,
      signers: [CC_PAYER, ana.address],
      instructions: [{ program: CORE, accounts: [CARD, ana.address] }],
      usdcChange: { [ana.address]: SALE_USDC, [CC_PAYER]: -SALE_USDC },
      blockTime: T0 / 1000 + 60,
      slot: 700n,
    });
    expect((await post(id, "sold", { secret, signature, sellFor: "token" })).body.session).toMatchObject({
      state: "sold",
    });
    expect((await post(id, "swap-quote", { secret })).status).toBe(200);
  });
});

describe("a version 3 checkout file", () => {
  it("moves to version 4 in place, after a copy, and then takes one signature as sale and swap", async () => {
    const file = join(dir, "v3.sqlite");
    openCheckoutStore({ file, network: "devnet" }).close();
    const db = new DatabaseSync(file);
    db.exec(`DROP TRIGGER swap_signature_once;
      CREATE TRIGGER swap_signature_once AFTER UPDATE OF swap_signature ON sessions
      WHEN NEW.swap_signature IS NOT NULL AND NEW.swap_signature IS NOT OLD.swap_signature
      BEGIN INSERT INTO chain_signatures (signature, session, role) VALUES (NEW.swap_signature, NEW.id, 'swap'); END;
      PRAGMA user_version = 3;`);
    db.close();
    routes = routesWith({ swaps: swaps(), file: "v3.sqlite" });
    expect(existsSync(`${file}.v3.bak`)).toBe(true);
    const { id, secret } = await revealed();
    const { signature } = await sent(id, secret);
    landed(signature);
    expect(await read(id)).toMatchObject({ state: "sold", swap: { signature } });
    const after = new DatabaseSync(file);
    expect(after.prepare("PRAGMA user_version").get()).toEqual({ user_version: 4 });
    expect(after.prepare("SELECT role FROM chain_signatures WHERE signature = ?").all(signature)).toEqual([
      { role: "sale" },
    ]);
    after.close();
  });

  it("is refused by a file from a newer version", () => {
    const file = join(dir, "v5.sqlite");
    openCheckoutStore({ file, network: "devnet" }).close();
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version = 5;");
    db.close();
    expect(() => openCheckoutStore({ file, network: "devnet" })).toThrow("schema 5, not 4");
  });
});
