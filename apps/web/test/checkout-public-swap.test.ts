import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendTransactionMessageInstruction,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getBase58Decoder,
  getTransactionEncoder,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

const T0 = 1_800_000_000_000;
const FROG = "FroG333333333333333333333333333333333333pump";
const CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const CC_PAYER = "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv";
const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
let sales = 0;
/** Each checkout's own sale: one transaction ends one checkout only. */
const nextSale = () => getBase58Decoder().decode(new Uint8Array(64).fill(++sales));
const BASE = "https://kasor.test";
const BLOCKHASH = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash;
const VALID_UNTIL = 1_000n;
const SALE_USDC = 31_000_000n;

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** A transaction for `payer` to sign, as Jupiter would hand one back: here a memo, told apart by its words. */
function unsignedFor(payer: KeyPairSigner, words = "swap"): string {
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
  /** Kasor sells no Pack for the token: its creator can still mint or freeze it. */
  refused?: boolean;
  time: number;
  height: bigint;
  attempts: Map<string, SwapAttempt>;
  sent: string[];
  issued: { wallet: string; mint: string; usdc: bigint }[];
  ids: number;
  /** The Packs on sale for FROG now. */
  offered: string[];
};

let dir: string;
let w: World;
let ana: KeyPairSigner;
let ben: KeyPairSigner;
let routes: ReturnType<typeof createCheckoutRoutes>;

const swaps = (): CheckoutSwaps => ({
  balance: async () => SALE_USDC,
  issue: async (input) => {
    w.issued.push(input);
    return {
      transaction: Buffer.from(unsignedFor(ana, `swap ${w.issued.length}`), "base64"),
      validUntil: VALID_UNTIL,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      feeLamports: 12500,
    };
  },
  send: async (bytes) => {
    w.sent.push(base64(bytes));
  },
});

const routesWith = (options: { swaps?: CheckoutSwaps; file?: string; network?: "devnet" | "mainnet" }) =>
  createCheckoutRoutes({
    network: options.network ?? "devnet",
    apps: () => [],
    store: openCheckoutStore({
      file: join(dir, options.file ?? "checkout.sqlite"),
      network: options.network ?? "devnet",
    }),
    now: () => w.time,
    newId: () => (++w.ids).toString(16).padStart(32, "0"),
    purchaseOf: async (id) => w.purchases.get(id),
    purchaseWithCard: async () => undefined,
    readSale: async (signature) => w.sales.get(signature),
    readSwap: async (signature) => w.swaps.get(signature),
    depositQuote: () => undefined,
    buybackPayers: [CC_PAYER],
    packsOnSale: async () => w.offered,
    tokenRefused: async () => w.refused === true,
    swaps: options.swaps,
    chain: {
      attempt: async (signature) => w.attempts.get(signature) ?? "unknown",
      blockHeight: async () => w.height,
    },
  });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "checkout-swap-"));
  w = {
    purchases: new Map(),
    sales: new Map(),
    swaps: new Map(),
    time: T0,
    height: 900n,
    attempts: new Map(),
    sent: [],
    issued: [],
    ids: 0,
    offered: ["pokemon_25"],
  };
  ana = await newPlayer();
  ben = await newPlayer();
  routes = routesWith({ swaps: swaps() });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Answer = {
  code?: string;
  secret?: string;
  transaction?: string;
  quote?: Record<string, string | number>;
  session: Record<string, unknown>;
  sessions?: { id: string }[];
};
const call = async (on: typeof routes, method: "GET" | "POST", path: string, body?: unknown) => {
  const response = await on.handle(
    new Request(`${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: response.status, body: (await response.json()) as Answer };
};

/** Ana's checkout for FROG, her Card sold for 31 USDC in slot 700. */
async function sold(on = routes, destination: string | null = FROG) {
  const wallet = ana.address;
  const opened = await call(on, "POST", "/api/checkout/sessions", { destination, wallet });
  const id = opened.body.session.id as string;
  const secret = opened.body.secret as string;
  expect(await on.beforeReserve(id, "pokemon_25", wallet)).toBeUndefined();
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
  expect(await on.bindPurchase(id, `p-${id}`, true, "pokemon_25")).toBeUndefined();
  w.purchases.set(`p-${id}`, {
    ...paid,
    payment: "paid",
    hold: "used",
    card: { address: CARD, name: "Pikachu", imageUrl: null },
  });
  const sale = nextSale();
  w.sales.set(sale, {
    failed: false,
    signers: [CC_PAYER, wallet],
    instructions: [{ program: CORE, accounts: [CARD, wallet] }],
    usdcChange: { [wallet]: SALE_USDC, [CC_PAYER]: -SALE_USDC },
    blockTime: T0 / 1000 + 60,
    slot: 700n,
  });
  expect(
    (await call(on, "POST", `/api/checkout/sessions/${id}/sold`, { signature: sale, secret })).body,
  ).toMatchObject({ session: { state: "sold" } });
  return { id, secret };
}

const quote = (id: string, secret?: string) =>
  call(routes, "POST", `/api/checkout/sessions/${id}/swap-quote`, { secret });
const send = (id: string, secret: string, signedTransaction: string) =>
  call(routes, "POST", `/api/checkout/sessions/${id}/swap`, { secret, signedTransaction });
const read = async (id: string) => (await call(routes, "GET", `/api/checkout/sessions/${id}`)).body.session;

/** The swap's proof as the chain would show it: exactly the sale spent, FROG received, after the sale. */
const proof = (over: Partial<SwapRead> = {}): SwapRead => ({
  failed: false,
  signers: [ana.address],
  usdcChange: -SALE_USDC,
  received: 41_200n,
  decimals: 6,
  blockTime: T0 / 1000 + 120,
  slot: 760n,
  ...over,
});

async function signedQuote(id: string, secret: string) {
  return signAs(ana, (await quote(id, secret)).body.transaction as string);
}
async function sent(id: string, secret: string) {
  const signed = await signedQuote(id, secret);
  const reply = await send(id, secret, signed);
  expect(reply.status).toBe(202);
  return reply.body.session.swapPending as string;
}

describe("Kasor issues the swap of Ana's whole sale into FROG", () => {
  it("quotes exactly the sale's USDC for Ana's wallet, and hands her the transaction to sign", async () => {
    const { id, secret } = await sold();
    const reply = await quote(id, secret);
    expect(reply.status).toBe(200);
    expect(w.issued).toEqual([{ wallet: ana.address, mint: FROG, usdc: SALE_USDC }]);
    expect(reply.body.quote).toEqual({
      inAmount: "31000000",
      outAmount: "41000",
      minOut: "40000",
      validUntil: "1000",
      impact: 0.004,
      feeLamports: 12500,
      // 100 blocks are left on the quote's blockhash, about 0.4 s each.
      validForSecs: 40,
    });
    expect(typeof reply.body.transaction).toBe("string");
  });

  it("issues nothing without the secret, before the sale, for a USDC checkout, or where swaps are off", async () => {
    const { id } = await sold();
    expect((await quote(id)).body.code).toBe("WRONG_SECRET");
    const usdc = await sold(routes, null);
    expect((await quote(usdc.id, usdc.secret)).body.code).toBe("NO_DEPOSIT_TOKEN");
    const off = routesWith({ file: "off.sqlite" });
    const there = await sold(off);
    const reply = await call(off, "POST", `/api/checkout/sessions/${there.id}/swap-quote`, {
      secret: there.secret,
    });
    expect(reply).toMatchObject({ status: 409, body: { code: "SWAPS_OFF" } });
    expect(w.issued).toEqual([]);
  });

  it("quotes no swap into a token Kasor sells no Pack for: the sale's USDC stays in the wallet", async () => {
    const { id, secret } = await sold();
    w.refused = true;
    expect(await quote(id, secret)).toMatchObject({
      status: 409,
      body: {
        code: "TOKEN_NOT_SOLD_INTO",
        error: "Kasor does not swap into this token: the sale's USDC stays in the wallet.",
      },
    });
    expect(w.issued).toEqual([]);
  });

  it("asks only the route whether the sale can be swapped: no Pack on sale for the token changes nothing", async () => {
    const { id, secret } = await sold();
    w.offered = [];
    expect((await quote(id, secret)).status).toBe(200);
    expect(w.issued).toEqual([{ wallet: ana.address, mint: FROG, usdc: SALE_USDC }]);
  });

  it("sends only the issued transaction, signed by Ana, and keeps it before sending it", async () => {
    const { id, secret } = await sold();
    const issued = (await quote(id, secret)).body.transaction as string;
    expect((await send(id, secret, await signAs(ana, unsignedFor(ana, "another swap")))).body.code).toBe(
      "SWAP_NOT_ISSUED",
    );
    expect(await send(id, secret, await signAs(ben, unsignedFor(ben)))).toMatchObject({
      status: 400,
      body: { code: "NOT_SIGNED" },
    });
    expect((await send(id, secret, issued)).body.code).toBe("NOT_SIGNED");
    expect(w.sent).toEqual([]);

    const signed = await signAs(ana, issued);
    const reply = await send(id, secret, signed);
    expect(reply).toMatchObject({ status: 202, body: { session: { swapPending: expect.any(String) } } });
    expect(w.sent).toEqual([signed]);
    // The same bytes again answer the same pending swap, and a new quote waits until it is decided.
    expect((await send(id, secret, signed)).status).toBe(202);
    expect((await quote(id, secret)).body.code).toBe("SWAP_PENDING");
  });

  it("refuses a signed swap past its last valid block height", async () => {
    const { id, secret } = await sold();
    const issued = (await quote(id, secret)).body.transaction as string;
    w.height = VALID_UNTIL + 1n;
    expect((await send(id, secret, await signAs(ana, issued))).body.code).toBe("SWAP_EXPIRED");
    expect(w.sent).toEqual([]);
  });
});

describe("settling the swap from the finalized chain", () => {
  it("records what Ana received once the swap is finalized and proven", async () => {
    const { id, secret } = await sold();
    const signature = await sent(id, secret);
    w.attempts.set(signature, "landed");
    w.swaps.set(signature, proof());
    expect(await read(id)).toMatchObject({
      state: "sold",
      sale: { amount: "31000000" },
      swap: { signature, mint: FROG, amount: "41200", decimals: 6 },
    });
    expect(await read(id)).not.toHaveProperty("swapPending");
  });

  it("sends the same bytes again while the chain has not decided, and keeps the swap pending", async () => {
    const { id, secret } = await sold();
    await sent(id, secret);
    await read(id);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]).toBe(w.sent[0]);
    expect(await read(id)).toHaveProperty("swapPending");
  });

  it("recovers an unanswered swap across restarts without issuing a second conversion", async () => {
    const { id, secret } = await sold();
    const signature = await sent(id, secret);
    const sale = (await read(id)).sale;
    routes = routesWith({ swaps: swaps() });
    expect(await read(id)).toMatchObject({ sale, swapPending: signature });
    expect((await quote(id, secret)).body.code).toBe("SWAP_PENDING");
    expect(w.issued).toHaveLength(1);
    expect(new Set(w.sent).size).toBe(1);

    w.attempts.set(signature, "landed");
    w.swaps.set(signature, proof());
    const receipt = { sale, swap: { signature, mint: FROG, amount: "41200", decimals: 6 } };
    expect(await read(id)).toMatchObject(receipt);
    routes = routesWith({ swaps: swaps() });
    expect(await read(id)).toMatchObject(receipt);
    expect((await quote(id, secret)).body.code).toBe("SWAPPED");
    expect(w.issued).toHaveLength(1);
    expect(new Set(w.sent).size).toBe(1);
  });

  it("forgets a swap the chain refused or let expire, keeps the sale, and quotes afresh", async () => {
    for (const outcome of ["refused", "expired"] as const) {
      routes = routesWith({ swaps: swaps(), file: `${outcome}.sqlite` });
      const { id, secret } = await sold();
      const signature = await sent(id, secret);
      w.attempts.set(signature, outcome);
      const after = await read(id);
      expect(after, outcome).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
      expect(after, outcome).not.toHaveProperty("swapPending");
      expect((await quote(id, secret)).status, outcome).toBe(200);
    }
  });

  it("holds a swap that landed but cannot be proven, and offers no other", async () => {
    const cases: [string, Partial<SwapRead>][] = [
      ["failed on chain", { failed: true }],
      ["received a different mint", { received: 0n }],
      ["spent less than the sale", { usdcChange: -SALE_USDC + 1n }],
      ["spent more than the sale", { usdcChange: -SALE_USDC - 1n }],
      ["paid less than the quote's least", { received: 39_999n }],
      ["landed before the sale", { slot: 700n }],
      ["signed by another wallet", { signers: [CC_PAYER] }],
    ];
    for (const [what, over] of cases) {
      const file = `${what.replaceAll(" ", "-")}.sqlite`;
      routes = routesWith({ swaps: swaps(), file });
      const { id, secret } = await sold();
      const signature = await sent(id, secret);
      w.attempts.set(signature, "landed");
      w.swaps.set(signature, proof(over));
      const after = await read(id);
      expect(after, what).toMatchObject({ swapUnverified: true });
      expect(after, what).not.toHaveProperty("swap");
      expect((await quote(id, secret)).body.code, what).toBe("SWAP_UNVERIFIED");
    }
  });

  it("waits while a finalized swap's transaction cannot be read yet", async () => {
    const { id, secret } = await sold();
    const signature = await sent(id, secret);
    w.attempts.set(signature, "landed");
    expect(await read(id)).toMatchObject({ swapPending: signature });
  });

  it("keeps Ana's choice of USDC: Your Cards stops listing it, and the swap can still be asked for later", async () => {
    const { id, secret } = await sold();
    const keepUsdc = (secret?: string) =>
      call(routes, "POST", `/api/checkout/sessions/${id}/keep-usdc`, { secret });
    const listed = async () =>
      (
        (await call(routes, "GET", `/api/checkout/sessions?wallet=${ana.address}`)).body.sessions as {
          id: string;
        }[]
      ).map((x) => x.id);
    expect(await listed()).toEqual([id]);
    expect(await keepUsdc()).toMatchObject({ status: 401, body: { code: "WRONG_SECRET" } });
    expect(await keepUsdc(secret)).toMatchObject({
      status: 200,
      body: { session: { state: "sold", usdcKept: true } },
    });
    expect(await read(id)).toMatchObject({ usdcKept: true });
    expect(await listed()).toEqual([]);
    expect((await quote(id, secret)).status).toBe(200);
  });

  it("takes Keep USDC only after the sale, and not once the sale is swapped", async () => {
    const { id, secret } = await sold();
    const signature = await sent(id, secret);
    w.swaps.set(signature, proof());
    w.attempts.set(signature, "landed");
    await read(id);
    const after = await call(routes, "POST", `/api/checkout/sessions/${id}/keep-usdc`, { secret });
    expect(after).toMatchObject({ status: 409, body: { code: "SWAPPED" } });
  });
});

it("keeps the sale and issues no transaction if the Player has already spent part of its USDC", async () => {
  routes = routesWith({ swaps: { ...swaps(), balance: async () => SALE_USDC - 1n } });
  const { id, secret } = await sold();
  expect((await quote(id, secret)).body.code).toBe("SALE_FUNDS_SHORT");
  expect(w.issued).toHaveLength(0);
  expect((await read(id)).state).toBe("sold");
});
it("limits the swap quote to a minute even with a later block expiry", async () => {
  const { id, secret } = await sold();
  w.height = 500n;
  expect((await quote(id, secret)).body.quote?.validForSecs).toBe(60);
});

it.each(["funds", "refusal"])(
  "rechecks %s after wallet approval before sending a conversion",
  async (change) => {
    let balance = SALE_USDC;
    routes = routesWith({ swaps: { ...swaps(), balance: async () => balance } });
    const { id, secret } = await sold();
    const signed = await signedQuote(id, secret);
    if (change === "funds") balance -= 1n;
    else w.refused = true;
    expect(await send(id, secret, signed)).toMatchObject({
      status: 409,
      body: { code: change === "funds" ? "SALE_FUNDS_SHORT" : "TOKEN_NOT_SOLD_INTO" },
    });
    expect(w.sent).toEqual([]);
    expect(await read(id)).toMatchObject({ state: "sold" });
    balance = SALE_USDC;
    w.refused = false;
    expect((await quote(id, secret)).status).toBe(200);
  },
);

it("never renews an expired quote by spending a minute building the transaction", async () => {
  const live = swaps();
  routes = routesWith({
    swaps: {
      ...live,
      issue: async (input) => {
        const reply = await live.issue(input);
        w.time += 60_000;
        return reply;
      },
    },
  });
  const { id, secret } = await sold();
  expect(await quote(id, secret)).toMatchObject({ status: 409, body: { code: "SWAP_EXPIRED" } });
  expect(w.sent).toEqual([]);
  expect(await read(id)).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
});

it("refuses to replay a conversion from a different checkout, even for equal proceeds", async () => {
  const first = await sold();
  const signature = await sent(first.id, first.secret);
  w.attempts.set(signature, "landed");
  w.swaps.set(signature, proof());
  expect(await read(first.id)).toHaveProperty("swap");
  const second = await sold();
  // Model Jupiter handing back the same message and blockhash for the same amount and wallet.
  w.issued.length = 0;
  const signed = await signedQuote(second.id, second.secret);
  expect((await send(second.id, second.secret, signed)).body.code).toBe("SWAP_USED");
  expect(await read(second.id)).not.toHaveProperty("swap");
  expect(w.sent).toHaveLength(1);
});

it("will not issue or relay a devnet checkout on a different network after restart", async () => {
  const { id, secret } = await sold();
  const signed = await signedQuote(id, secret);
  routes = routesWith({ swaps: swaps(), network: "mainnet" });
  expect((await quote(id, secret)).status).toBe(404);
  expect((await send(id, secret, signed)).status).toBe(404);
  expect(w.sent).toEqual([]);
  routes = routesWith({ swaps: swaps() });
  expect(await read(id)).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
});

it("stops retries when a landed swap has contradictory finalized token balances", async () => {
  const { id, secret } = await sold();
  const signature = await sent(id, secret);
  w.attempts.set(signature, "landed");
  w.swaps.set(signature, "invalid");
  expect(await read(id)).toMatchObject({ swapUnverified: true, sale: { amount: "31000000" } });
  expect((await quote(id, secret)).body.code).toBe("SWAP_UNVERIFIED");
  expect(w.sent).toHaveLength(1);
});

it("rechecks proceeds and destination at submission and retries only the conversion", async () => {
  let balance = SALE_USDC;
  routes = routesWith({ swaps: { ...swaps(), balance: async () => balance } });
  const { id, secret } = await sold();
  const first = await quote(id, secret);
  const signed = await signAs(ana, first.body.transaction as string);
  balance--;
  expect((await send(id, secret, signed)).body.code).toBe("SALE_FUNDS_SHORT");
  balance = SALE_USDC;
  w.refused = true;
  expect((await send(id, secret, signed)).body.code).toBe("TOKEN_NOT_SOLD_INTO");
  expect(w.sent).toEqual([]);
  expect((await read(id)).state).toBe("sold");
  w.refused = false;
  const retry = await quote(id, secret);
  expect((await send(id, secret, signed)).body.code).toBe("SWAP_NOT_ISSUED");
  const replacement = await signAs(ana, retry.body.transaction as string);
  expect((await send(id, secret, replacement)).status).toBe(202);
  expect(w.sent).toEqual([replacement]);
  expect(w.issued).toEqual(Array(2).fill({ wallet: ana.address, mint: FROG, usdc: SALE_USDC }));
});
