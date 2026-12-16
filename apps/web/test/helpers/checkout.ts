import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { expect, onTestFinished } from "vitest";
import type { CheckoutApp } from "@/server/checkout/apps";
import type { SwapAttempt } from "@/server/checkout/issuedTransaction";
import type {
  CheckoutDeps,
  CheckoutPurchase,
  createCheckoutSessions,
  SaleRead,
} from "@/server/checkout/session";
import { openCheckoutStore } from "@/server/checkout/store";
import { MEMO } from "../support/packs";
export function ok<T extends object>(result: T): Exclude<T, { status: number }> {
  if ("status" in result) expect.fail(JSON.stringify(result));
  return result as Exclude<T, { status: number }>;
}
export async function current(sessions: ReturnType<typeof createCheckoutSessions>, id: string) {
  return (await sessions.refresh(id)) ?? expect.fail(`Missing checkout ${id}`);
}
export const T0 = 1_800_000_000_000;
export const KEY = "ck_test_7f3a9c1e5b2d4f6a8c0e1b3d5f7a9c1e";
export const OTHER_KEY = "ck_test_00000000000000000000000000000000";
export const ANA = "8xAnA1111111111111111111111111111111111111";
export const BEN = "9xBen2222222222222222222222222222222222222";
export const CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
export const SALE_1 = `${"5".repeat(87)}1`;
/** Collector Crypt's devnet buyback payer, which co-signs every sale and pays its USDC. */
export const CC_PAYER = "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv";
export const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
export const FROG = "FroG333333333333333333333333333333333333pump";
export const USDC = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
export const delivered = { address: CARD, name: "Pikachu PSA 9", imageUrl: null };
export const perps: CheckoutApp = {
  id: "ben-perps",
  name: "Ben's Perps",
  returnUrls: ["https://perps.example/deposit"],
  theme: { accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" },
  packs: ["pokemon_25", "pokemon_50"],
  alwaysSell: false,
  keyHash: createHash("sha256").update(KEY).digest("hex"),
};
export const casino: CheckoutApp = {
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
  /** The Packs on sale, whatever the checkout's token. */
  onSale: string[];
  ids: number;
  /** The chain's block height, and what it says of each attempt the server asks after (with the height it gave). */
  height: bigint;
  attempts: Map<string, SwapAttempt>;
  asked: [string, bigint][];
};

export function publicWorld() {
  const dir = mkdtempSync(join(tmpdir(), "checkout-public-"));
  const w: World = {
    now: T0,
    purchases: new Map(),
    sales: new Map(),
    onSale: ["pokemon_25", "pokemon_50"],
    ids: 0,
    height: 1_000n,
    attempts: new Map(),
    asked: [],
  };

  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const depsOf = (): CheckoutDeps => ({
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

  return { dir, w, depsOf };
}
export const purchase = (over: Partial<CheckoutPurchase> = {}): CheckoutPurchase => ({
  wallet: ANA,
  packType: "pokemon_25",
  price: 25_000_000n,
  payment: "unsigned",
  hold: "live",
  signature: null,
  card: null,
  ...over,
});

export const sale = (over: Partial<SaleRead> = {}): SaleRead => ({
  failed: false,
  signers: [CC_PAYER, ANA],
  instructions: [{ program: CORE, accounts: [CARD, ANA] }],
  usdcChange: { [ANA]: 31_000_000n, [CC_PAYER]: -31_000_000n },
  blockTime: T0 / 1000 + 60,
  slot: 700n,
  ...over,
});

/** What the pack route does around its reservation: ask, reserve (here: record the Purchase), bind. */
export const reserveFor =
  (
    checkout: () => Pick<ReturnType<typeof createCheckoutSessions>, "beforeReserve" | "bindPurchase">,
    world: () => World,
  ) =>
  async (
    session: string,
    packType: string,
    purchaseId: string,
    opts: { wallet?: string; created?: boolean } = {},
  ) => {
    const wallet = opts.wallet ?? ANA;
    const refused = await checkout().beforeReserve(session, packType, wallet);
    if (refused) return refused;
    if (opts.created !== false) world().purchases.set(purchaseId, purchase({ packType, wallet }));
    return checkout().bindPurchase(session, purchaseId, opts.created !== false, packType);
  };

const BLOCKHASH = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash;
export const VALID_UNTIL = 1_000n;
export const SALE_USDC = 31_000_000n;

export const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** A transaction for `payer` to sign, as Jupiter would hand one back: here a memo, told apart by its words. */
export function unsignedFor(payer: KeyPairSigner, words = "swap"): string {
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

/** Ana's checkout with her Pikachu revealed and still in her wallet. */
export async function revealCard(
  sessions: ReturnType<typeof createCheckoutSessions>,
  purchases: Map<string, CheckoutPurchase>,
  wallet: string,
  destination: string | null,
) {
  const {
    session: { id },
  } = ok(await sessions.openPublic({ destination, wallet }));
  expect(await sessions.beforeReserve(id, "pokemon_25", wallet)).toBeUndefined();
  const paid: CheckoutPurchase = {
    wallet,
    packType: "pokemon_25",
    price: 25_000_000n,
    payment: "unsigned",
    hold: "live",
    signature: null,
    card: null,
  };
  purchases.set(`p-${id}`, paid);
  expect(await sessions.bindPurchase(id, `p-${id}`, true, "pokemon_25")).toBeUndefined();
  purchases.set(`p-${id}`, {
    ...paid,
    payment: "paid",
    hold: "used",
    card: { address: CARD, name: "Pikachu", imageUrl: null },
  });

  return { id };
}
