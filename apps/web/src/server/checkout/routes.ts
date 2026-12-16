import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { colorsProblem, IMAGE_FIELDS, LOOK_VALUES, readLook } from "@kasor/checkout";
import {
  BUBBLEGUM_PROGRAM_ADDRESS,
  MPL_CORE_PROGRAM_ADDRESS,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import type {
  CardOrigin,
  DepositQuote,
  PublicSessionView,
  SessionState,
  WindowSession,
} from "@/lib/checkout/session";
import { depositOf, rehearsedSwap } from "@/lib/checkout/swapMode";
import { NETWORKS, type Network } from "@/lib/config";
import { USDC_DECIMALS } from "@/lib/money";
import { SaleSwapUnfit } from "@/lib/saleSwap";
import { SwapRefused } from "@/lib/tokenSwap";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { definiteCache } from "@/server/definiteCache";
import { createLimiter, limitMessage } from "@/server/limiter";
import type { Hold } from "@/server/purchases/store";
import { visitorAddress } from "@/server/visitor";
import { type CheckoutApp, keyMatches, returnAllowed } from "./apps";
import { feeOf, owedOf, PACK_FEE_BPS, PAGE_OWNER_SHARE_BPS } from "./fees";
import { CHECKOUT_OFF, type Refusal, refusal } from "./refusal";
import { messageHashOf, signedByWallet } from "./signed";
import type { AppSession, CheckoutStore, Pending, PublicSession, StoredLook, StoredSession } from "./store";
import type { SwapAttempt } from "./swapAttempt";

/** What the checkout needs from the purchase record: the payment and the Card are judged there, never by the window. */
export type CheckoutPurchase = {
  wallet: string;
  packType: string | null;
  /** The pack's price in USDC base units (6 decimals). */
  price: bigint | null;
  payment: "unsigned" | "accepted" | "paid" | "failed" | "expired";
  /** The Card has reached its owner. A candidate alone never counts toward discovery. */
  delivered?: boolean;
  /** When the pack was reserved. */
  createdAt?: number;
  /** The reservation's hold; a pack never paid for whose hold is gone can be replaced. */
  hold?: Hold;
  signature: string | null;
  card: { address: string; name: string; imageUrl: string | null } | null;
};

/** One finalized transaction as the sale check reads it (`saleFromTransaction`). */
export type SaleRead = {
  failed: boolean;
  signers: string[];
  /** The transaction's top-level instructions: each program and the accounts it was given. */
  instructions: { program: string; accounts: string[]; compressedCard?: string }[];
  /** Each owner's change in USDC base units across the transaction. */
  usdcChange: Record<string, bigint>;
  blockTime: number | null;
  /** The slot it landed in, which orders it against the swap that follows. */
  slot?: bigint | null;
};

/** One finalized swap as the swap check reads it, for the Player's wallet and the app's deposit token. */
export type SwapRead = {
  failed: boolean;
  signers: string[];
  /** The wallet's change in USDC base units: negative for what the swap spent. */
  usdcChange: bigint;
  /** What the wallet gained of the deposit token, in its base units (lamports for SOL, the fee added back). */
  received: bigint;
  decimals: number;
  blockTime: number | null;
  slot?: bigint | null;
};

/**
 * One paid rip through an app's checkout, as the fee record lists it. Amounts are USDC base units; `share` is what the
 * app is owed now: the rip's part, and the sale's once `state` is sold.
 */
export type RipRecord = {
  app: string;
  session: string;
  openedAt: number;
  reference: string | null;
  wallet: string;
  pack: string | null;
  price: string;
  paymentSignature: string | null;
  packFeeBps: number;
  packFee: string;
  share: string;
  state: SessionState;
};

/**
 * One pack reserved from a published token page, paid for and delivered, as the fee record lists it for the page's
 * owner: the same packs, by the same date, as the owner's own report counts. `saleSignature` is set once the Card is
 * sold through the checkout, which adds the sale's part to `share`.
 */
export type OwnerRipRecord = Omit<RipRecord, "app" | "reference"> & {
  owner: string;
  page: string;
  source: "page" | "button";
  purchase: string;
  reservedAt: number;
  saleSignature: string | null;
};

export type CheckoutDeps = {
  network: Network;
  apps: () => CheckoutApp[];
  store: CheckoutStore;
  now: () => number;
  newId: () => string;
  purchaseOf: (purchaseId: string) => Promise<CheckoutPurchase | undefined>;
  /** The newest Purchase that delivered this Card, if Kasor sold one. */
  purchaseWithCard: (card: string) => Promise<string | undefined>;
  readSale: (signature: string) => Promise<SaleRead | undefined>;
  readSwap: (
    signature: string,
    of: { wallet: string; mint: string },
  ) => Promise<SwapRead | "invalid" | undefined>;
  /** CoinGecko's price of an amount of USDC in a token; undefined on a server without a CoinGecko key. */
  depositQuote: () => ((mint: string, usdc: bigint) => Promise<DepositQuote>) | undefined;
  /** The addresses Collector Crypt pays a Card's buyback from, which co-sign the sale. */
  buybackPayers: readonly string[];
  /**
   * The Packs a token's own checkout offers now (null: USDC), read again before every reservation. Without it no
   * public session opens (ADR 0016).
   */
  /** The codes of the Packs on sale: what a Player's own checkout may offer, whatever its token. */
  packsOnSale?: () => Promise<string[]>;
  pagesUnavailable?: boolean;
  customized?: (mint: string) => boolean;
  published?: (id: string) => { mint: string; revision: number; packs: string[]; owner: string } | undefined;
  /** Swaps of a sale into its destination, where they run (mainnet): elsewhere a sold public checkout is finished. */
  swaps?: CheckoutSwaps;
  /** Where a signed transaction stands, read through the SDK's attempt rule; swaps need it. */
  chain?: ChainAttempts;
};

/** The two chain reads a signed sale or swap is settled with. */
export type ChainAttempts = {
  attempt(signature: string, validUntil: bigint): Promise<SwapAttempt>;
  blockHeight(): Promise<bigint>;
};

/** The swap of a sale's USDC into a token, as the server issues, sends and settles it (ADR 0016). */
export type CheckoutSwaps = {
  balance: (wallet: string) => Promise<bigint>;
  /** A swap of exactly `usdc` into `mint` for `wallet` to sign, with its quote and its last valid block height. */
  issue(input: { wallet: string; mint: string; usdc: bigint }): Promise<{
    transaction: Uint8Array;
    feeLamports: number;
    validUntil: bigint;
    outAmount: bigint;
    minOut: bigint;
    /** How far the swap moves the token's price, as a fraction. */
    impact: number;
  }>;
  /**
   * The Card's sale to Collector Crypt and the swap of what it pays into `mint`, as one transaction for `wallet` alone
   * to sign. Throws `SaleSwapUnfit` when the two do not share a transaction: the sale then takes two approvals.
   */
  issueSale?(input: { wallet: string; card: string; mint: string }): Promise<{
    transaction: Uint8Array;
    feeLamports: number;
    validUntil: bigint;
    /** What the sale pays, in USDC base units: all of it is swapped. */
    sale: bigint;
    outAmount: bigint;
    minOut: bigint;
    impact: number;
    /** When Collector Crypt's Quote inside it runs out, in Unix seconds. */
    quoteExpiresAt: number;
  }>;
  /** Sends signed bytes; whatever it answers, the chain decides on later reads. */
  send(bytes: Uint8Array): Promise<void>;
};

const ID = /^[0-9a-f]{32}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/;
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY_BYTES = 8 * 1024;
/** An App's open carries its look: two images of at most 64 KiB each, as base64, with room for the rest. */
const MAX_OPEN_BYTES = 192 * 1024;
/** The most USDC a deposit-token price is asked for: a $1,000 pack's best Card sells for well under it. */
const MAX_QUOTE_USDC = 100_000_000_000n;
/** A session whose pack was not paid for reads abandoned after this long without a change. */
export const ABANDON_AFTER_MS = 30 * 60_000;
/** How long a returning Player is offered a pack an earlier session paid for. */
const WAITING_FOR_MS = 30 * 86_400_000;
/** How far a sale's block time may sit before the session opened, for the chain's clock against ours. */
const CLOCK_SLACK_SECS = 120;
/** Programs that include the Card address in their accounts. */
const CARD_PROGRAMS: readonly string[] = [MPL_CORE_PROGRAM_ADDRESS, TOKEN_METADATA_PROGRAM_ADDRESS];

/** One Card's checkout, read by anyone: `GET /api/checkout/cards/<card>`. */
export const CARD_ORIGIN_PATH = /^\/api\/checkout\/cards\/([^/]+)$/;

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (r: Refusal, extra: Record<string, unknown> = {}) =>
  json(r.status, { error: r.error, code: r.code, ...extra });

const NOT_FOUND = refusal(404, "NOT_FOUND", "No such checkout session.");
const WRONG_KEY = refusal(401, "WRONG_KEY", "This key is not the app's server key.");
const ENDED = refusal(409, "SESSION_ENDED", "This checkout has ended.");
const NOT_REVEALED = refusal(409, "NOT_REVEALED", "This checkout's Card has not been revealed yet.");
const NOT_SOLD = refusal(409, "NOT_SOLD", "This checkout's Card has not been sold.");
const NO_DEPOSIT_TOKEN = refusal(409, "NO_DEPOSIT_TOKEN", "This app takes its deposits in USDC.");
const BAD_WALLET = refusal(400, "BAD_WALLET", "wallet must be a Solana address.");
const SWAP_PENDING = refusal(409, "SWAP_PENDING", "A swap of this sale is on its way.");
const SWAPPED = refusal(409, "SWAPPED", "This checkout's sale was swapped already.");
const NO_SWAP = refusal(503, "NO_SWAP", "No swap can be built right now.");
/**
 * How many blocks a blockhash can still land a transaction after the block it names. A sale's blockhash already exists
 * when its signature reaches Kasor, so the sale lands by the height read then plus this, or never.
 */
const BLOCKHASH_LIFE = 151n;
/** About how long a number of blocks takes to pass, at Solana's 400 ms slots: what a quote shows as its time left. */
const SWAP_LIFETIME_MS = 60_000;
const SALE_ON_ITS_WAY = refusal(409, "SALE_PENDING", "A sale of this Card is on its way.");
const SALE_UNVERIFIED = refusal(
  409,
  "SWAP_UNVERIFIED",
  "A sale of this Card landed and is being checked by Kasor.",
);
const SALE_SWAP_UNFIT = refusal(
  409,
  "SALE_SWAP_UNFIT",
  "This sale and its swap do not fit one transaction: it takes two approvals.",
);
const SWAP_EXPIRED = refusal(409, "SWAP_EXPIRED", "This quote has expired. Ask for a fresh one.");
const secondsOfBlocks = (blocks: bigint) => (blocks > 0n ? Math.floor((Number(blocks) * 400) / 1000) : 0);
const WRONG_SECRET = refusal(401, "WRONG_SECRET", "This is not the secret this checkout was opened with.");
/** How many of a wallet's checkouts the recovery list returns. */
const RECOVERY_LIST = 20;
/** Holds that end a reservation nobody paid for: its session may take another pack. */
const GONE_HOLDS: readonly (Hold | undefined)[] = ["cancelled", "lapsed", "superseded", "void"];

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const secretMatches = (s: PublicSession, secret: unknown) => {
  if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return false;
  return timingSafeEqual(Buffer.from(sha256(secret), "hex"), Buffer.from(s.secretHash, "hex"));
};

/** A purchase that can no longer be paid: its session may hold another in its place. */
const replaceable = (p: CheckoutPurchase | undefined) =>
  p === undefined ||
  p.payment === "failed" ||
  p.payment === "expired" ||
  (p.payment === "unsigned" && GONE_HOLDS.includes(p.hold));

const TOO_LARGE = refusal(
  413,
  "TOO_LARGE",
  `A request with no App's key is at most ${MAX_BODY_BYTES / 1024} KiB.`,
);
const OPEN_TOO_LARGE = refusal(
  413,
  "TOO_LARGE",
  `An open request is at most ${MAX_OPEN_BYTES / 1024} KiB: give each image at most 64 KiB.`,
);

/**
 * The look a new session keeps: the App's own, checked as the package checks it, with every colour it leaves out
 * taken from the registration and checked together, and each image by its hash.
 */
function lookOf(
  app: CheckoutApp,
  raw: unknown,
): { look: StoredLook; images: { hash: string; data: string }[] } | { error: string } {
  const read = readLook(raw);
  if (!read.ok) return { error: read.error };
  const colors = { ...app.theme, ...read.look.colors };
  // Colours the look leaves alone were the registration's choice, and are not the look's to answer for.
  const problem = Object.keys(read.look.colors ?? {}).length > 0 && colorsProblem(colors);
  if (problem) return { error: `look.colors, with the registration's for those it leaves out: ${problem}` };
  const images = IMAGE_FIELDS.flatMap((field) => {
    const data = read.look[field];
    return data ? [{ field, hash: createHash("sha256").update(data).digest("hex"), data }] : [];
  });
  return {
    look: {
      colors,
      ribbon: read.look.ribbon ?? LOOK_VALUES.ribbon[0],
      reveal: read.look.reveal ?? LOOK_VALUES.reveal[0],
      ...Object.fromEntries(images.map((i) => [i.field, i.hash])),
    },
    images: images.map(({ hash, data }) => ({ hash, data })),
  };
}

/** A JSON object of at most `max` characters; "too large" past it, nothing for anything else. */
async function readBody(
  request: Request,
  max: number,
): Promise<Record<string, unknown> | "too large" | undefined> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return "too large";
  const text = await request.text().catch(() => "");
  if (text.length > max) return "too large";
  try {
    const value = JSON.parse(text || "{}") as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

async function readJson(request: Request): Promise<Record<string, unknown> | undefined> {
  const body = await readBody(request, MAX_BODY_BYTES);
  return body === "too large" ? undefined : body;
}

/** Paid by the purchase record's word: its payment proven, or its Card delivered (which only a paid pack gets). */
const paidFor = (
  p: CheckoutPurchase | undefined,
): p is CheckoutPurchase & { payment: "paid" | "accepted" | "unsigned" } =>
  p !== undefined &&
  p.payment !== "failed" &&
  p.payment !== "expired" &&
  (p.payment === "paid" || p.card !== null);

/** A chain read may outlive the Purchase it was checking. */
const sameReveal = (before: CheckoutPurchase, current: CheckoutPurchase | undefined) =>
  paidFor(current) &&
  current.wallet === before.wallet &&
  current.signature === before.signature &&
  current.packType === before.packType &&
  current.price === before.price &&
  !!current.card &&
  current.card.address === before.card?.address;

const saleOf = (s: StoredSession) =>
  s.saleSignature && s.saleAmount !== null
    ? { signature: s.saleSignature, amount: s.saleAmount.toString() }
    : undefined;

const bearer = (request: Request) =>
  /^Bearer (\S{1,200})$/.exec(request.headers.get("authorization") ?? "")?.[1];

export function createCheckoutRoutes(deps: CheckoutDeps) {
  const { store, now } = deps;
  const mint = NETWORKS[deps.network].usdcMint;
  const openLimit = createLimiter({ windowMs: 60_000, max: 20, now });
  const changeLimit = createLimiter({ windowMs: 60_000, max: 60, now });
  const readLimit = createLimiter({ windowMs: 60_000, max: 240, now });
  const rankings = definiteCache<{ mint: string; count: number }[]>(60_000, now);
  async function mostOpened() {
    const end = now() + 1;
    const totals = new Map<string, number>();
    for (const row of store.tokenReservations(end - 86_400_000, end)) {
      const purchase = await deps.purchaseOf(row.purchase);
      if (purchase?.payment === "paid" && purchase.delivered && purchase.card)
        totals.set(row.mint, (totals.get(row.mint) ?? 0) + 1);
    }
    return [...totals]
      .map(([mint, count]) => ({ mint, count }))
      .sort((a, b) => b.count - a.count || a.mint.localeCompare(b.mint))
      .slice(0, 6);
  }
  const appOf = (id: string) => deps.apps().find((a) => a.id === id);

  const limited = (limiter: ReturnType<typeof createLimiter>, request: Request) => {
    const hit = limiter.hit(visitorAddress(request));
    return hit.ok ? undefined : refuse(refusal(429, "TOO_MANY", limitMessage(hit.retryAfterSecs)));
  };

  type Loaded = { s: StoredSession; app?: CheckoutApp; state: SessionState; purchase?: CheckoutPurchase };
  /** An App's session whose App is still registered: the only kind the App routes act on. */
  type AppLoaded = Loaded & { s: AppSession; app: CheckoutApp };
  const isApp = (l: Loaded | undefined): l is AppLoaded => l !== undefined && l.s.kind === "app" && !!l.app;

  /**
   * A sale may still end this checkout: it has not ended, or it is a Player's own token checkout whose Card she kept,
   * so she can still sell it for the token (a USDC checkout's kept Card sells by its own Sell). `SELLABLE` in the store.
   */
  const sellable = (s: StoredSession) =>
    !s.unverifiedSwap && (!s.ended || (s.ended === "kept" && s.kind === "public" && s.depositToken !== null));

  /** A sale-with-swap the wallet signed is on its way: until the chain decides it, the Card can go no other way. */
  const saleSwapPending = (s: StoredSession) => (s.ended !== "sold" ? s.pendingSwap : null);

  /** Whether the transaction moves `card` out of `wallet`: a Core or Token Metadata transfer, or a compressed one. */
  const movesCard = (read: SaleRead, card: string, wallet: string) =>
    read.instructions.some((ix) =>
      ix.program === BUBBLEGUM_PROGRAM_ADDRESS
        ? ix.compressedCard === card &&
          ix.accounts[3] === wallet &&
          !!ix.accounts[5] &&
          ix.accounts[5] !== wallet
        : CARD_PROGRAMS.includes(ix.program) && ix.accounts.includes(card),
    );

  function stateOf(s: StoredSession, purchase: CheckoutPurchase | undefined): SessionState {
    if (s.ended) return s.ended;
    if (paidFor(purchase)) return purchase.card ? "revealed" : "paid";
    return now() - s.updatedAt > ABANDON_AFTER_MS ? "abandoned" : "opened";
  }

  /** Reads a session with what its purchase says now, ending it sold on a sale the window reported before the chain had it. */
  async function load(id: unknown): Promise<Loaded | undefined> {
    let s = typeof id === "string" && ID.test(id) ? store.get(id) : undefined;
    if (!s) return undefined;
    const app = s.kind === "app" ? appOf(s.app) : undefined;
    if (s.kind === "app" && !app) return undefined;
    let purchase = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
    if (s.pendingSale && sellable(s) && s.purchaseId && paidFor(purchase) && purchase.card) {
      const signature = s.pendingSale.signature;
      const judged = await judgeSale(s, purchase, signature);
      if ("amount" in judged) {
        const forToken = s.kind === "app" || !!s.pendingSale.forToken;
        const current = await deps.purchaseOf(s.purchaseId);
        if (sameReveal(purchase, current))
          store.end(s, "sold", now(), { signature, amount: judged.amount, slot: judged.slot, forToken });
        purchase = current;
      } else if ("code" in judged || (await saleCannotLand(s.pendingSale))) {
        store.saleNotLanded(s, now());
      } else if (s.pendingSale.validUntil === null && deps.chain) {
        // The first height read failed. A later height still gives a conservative upper bound.
        const attempt = await saleAttempt(signature);
        if (attempt.validUntil !== null) store.saleReported(s, attempt, now());
      }
      // Another reader may have settled this signature while the chain was answering.
      s = store.get(s.id) as StoredSession;
    }
    if (s.rehearsalPending && s.depositToken && s.saleAmount !== null) {
      const quote = await deps
        .depositQuote()?.(s.depositToken, s.saleAmount)
        .catch(() => undefined);
      const result = quote?.mint === s.depositToken ? rehearsedSwap(deps.network, quote) : undefined;
      if (result)
        store.resolveRehearsal(
          s,
          s.kind === "app" && quote?.verdict === "cant-pay" ? undefined : result,
          now(),
        );
      s = store.get(s.id) as StoredSession;
    }
    if (s.pendingSwap && purchase) s = await settleSwap(s, purchase);
    return { s, app, purchase, state: stateOf(s, purchase) };
  }

  async function saleAttempt(signature: string): Promise<Pending> {
    const height = await deps.chain?.blockHeight().catch(() => undefined);
    return { signature, validUntil: height === undefined ? null : height + BLOCKHASH_LIFE, bytes: null };
  }

  /** A reported sale the chain has not shown: true once the attempt rule says it can no longer land. */
  async function saleCannotLand(pending: Pending): Promise<boolean> {
    if (pending.validUntil === null || !deps.chain) return false;
    const outcome = await deps.chain.attempt(pending.signature, pending.validUntil).catch(() => "unknown");
    return outcome === "expired" || outcome === "refused";
  }

  /**
   * Reads where the swap the server sent stands: recorded once finalized and proven, held as unverified when it landed
   * but cannot be proven, forgotten when the chain refused it or let it expire, and sent again while undecided.
   */
  async function settleSwap(s: StoredSession, purchase: CheckoutPurchase): Promise<StoredSession> {
    const pending = s.pendingSwap;
    if (!deps.chain || !deps.swaps || !pending?.validUntil || !s.issuedSwap || !s.depositToken) return s;
    const withSale = s.issuedSwap.sale !== undefined;
    let outcome: SwapAttempt;
    try {
      outcome = await deps.chain.attempt(pending.signature, pending.validUntil);
    } catch {
      return s;
    }
    const at = now();
    const reread = (changed: boolean) => (changed ? (store.get(s.id) as StoredSession) : s);
    if (outcome === "refused" || outcome === "expired") return reread(store.swapNotLanded(s, at));
    if (outcome === "unknown") {
      if (pending.bytes) await deps.swaps.send(Buffer.from(pending.bytes, "base64")).catch(() => undefined);
      return s;
    }
    const read = await deps.readSwap(pending.signature, { wallet: purchase.wallet, mint: s.depositToken });
    if (!read) return s;
    if (withSale) {
      const sale = await deps.readSale(pending.signature);
      if (!sale) return s;
      // One transaction: if it failed, neither the sale nor the swap happened.
      if (sale.failed || (read !== "invalid" && read.failed)) return reread(store.swapNotLanded(s, at));
      const wrong =
        read === "invalid"
          ? "its finalized token balances are inconsistent"
          : saleSwapProofFails(s.issuedSwap, sale, read, purchase);
      if (wrong) return reread(store.swapUnverified(s, { signature: pending.signature, reason: wrong }, at));
      if (read === "invalid") return s;
      return reread(
        store.soldAndSwapped(
          s,
          { amount: s.issuedSwap.inAmount, slot: sale.slot ?? null },
          {
            signature: pending.signature,
            mint: s.depositToken,
            amount: read.received,
            decimals: read.decimals,
          },
          at,
        ),
      );
    }
    if (read === "invalid")
      return reread(
        store.swapUnverified(
          s,
          { signature: pending.signature, reason: "its finalized token balances are inconsistent" },
          at,
        ),
      );
    const wrong = swapProofFails(s, read, purchase.wallet);
    if (wrong) return reread(store.swapUnverified(s, { signature: pending.signature, reason: wrong }, at));
    const swap = {
      signature: pending.signature,
      mint: s.depositToken,
      amount: read.received,
      decimals: read.decimals,
    };
    return reread(store.swapped(s, swap, at));
  }

  /**
   * Why a finalized sale-with-swap does not prove what was issued; undefined when it does. Collector Crypt's payer
   * does not sign it and the wallet's USDC only passes through, so it is judged by the Card leaving, the buyback
   * paying the sale, the wallet spending none of its own USDC and the token arriving.
   */
  function saleSwapProofFails(
    issued: NonNullable<StoredSession["issuedSwap"]>,
    sale: SaleRead,
    swap: SwapRead,
    purchase: CheckoutPurchase,
  ): string | undefined {
    const card = purchase.card?.address;
    if (!sale.signers.includes(purchase.wallet)) return "it was not signed by the wallet that held the Card";
    if (!card || !movesCard(sale, card, purchase.wallet)) return "it does not move this checkout's Card";
    const paid = deps.buybackPayers.reduce((sum, payer) => sum - (sale.usdcChange[payer] ?? 0n), 0n);
    if (paid < issued.inAmount) return "the vault's buyback did not pay the sale";
    if (swap.usdcChange !== 0n) return "it did not swap exactly the sale's USDC";
    if (swap.received < issued.minOut) return "it paid less than the quote's least";
    return undefined;
  }

  /** Why an issued swap that landed does not prove the sale was swapped as quoted; undefined when it does. */
  function swapProofFails(s: StoredSession, read: SwapRead, wallet: string): string | undefined {
    if (read.failed) return "it failed on chain";
    if (!read.signers.includes(wallet)) return "it was not signed by the wallet that sold the Card";
    if (s.saleAmount === null || -read.usdcChange !== s.saleAmount)
      return "it did not spend exactly the sale's USDC";
    if (s.issuedSwap && read.received < s.issuedSwap.minOut) return "it paid less than the quote's least";
    if (s.saleSlot === null || read.slot == null || read.slot <= s.saleSlot)
      return "it did not land after the sale";
    return undefined;
  }

  async function loadApp(id: unknown): Promise<AppLoaded | undefined> {
    const found = await load(id);
    return isApp(found) ? found : undefined;
  }

  /** A session this request has just written, read back. */
  async function reload(id: string): Promise<Loaded> {
    const found = await load(id);
    if (!found) throw new Error(`checkout session ${id} is gone after a write`);
    return found;
  }
  async function reloadApp(id: string): Promise<AppLoaded> {
    const found = await reload(id);
    if (!isApp(found)) throw new Error(`checkout session ${id} is not an App's`);
    return found;
  }

  function paidPart({ s, purchase }: Loaded) {
    const paid = paidFor(purchase);
    return {
      wallet: paid ? purchase.wallet : undefined,
      pack:
        paid && purchase.packType
          ? { code: purchase.packType, price: purchase.price?.toString(), signature: purchase.signature }
          : undefined,
      card: paid && purchase.card ? purchase.card : undefined,
      sale: saleOf(s),
      salePending:
        (s.pendingSale && sellable(s) ? s.pendingSale.signature : undefined) ?? saleSwapPending(s)?.signature,
      continuedIn: (s.kind === "app" && s.continuedIn) || undefined,
      rehearsalPending: s.rehearsalPending,
      rehearsedSwap: s.rehearsedSwap,
      swap: s.swap ? { ...s.swap, amount: s.swap.amount.toString() } : undefined,
    };
  }

  /** What the window may know: no app reference, nothing an app's server alone should read. */
  function windowView(loaded: AppLoaded): WindowSession {
    const { s, app, state } = loaded;
    return {
      id: s.id,
      state,
      app: {
        id: app.id,
        name: app.name,
        theme: s.look?.colors ?? app.theme,
        ...(s.depositToken ? { depositToken: s.depositToken } : {}),
      },
      packs: s.packs,
      alwaysSell: s.alwaysSell,
      look: {
        ribbon: s.look?.ribbon ?? LOOK_VALUES.ribbon[0],
        reveal: s.look?.reveal ?? LOOK_VALUES.reveal[0],
        ...Object.fromEntries(
          IMAGE_FIELDS.flatMap((field) => {
            const hash = s.look?.[field];
            const data = hash ? store.lookImage(hash) : undefined;
            return data ? [[field, data]] : [];
          }),
        ),
      },
      returnUrl: s.returnUrl,
      ...paidPart(loaded),
    };
  }

  /** What Ana's screen and her recovery list read of her own checkout: never its secret. */
  function publicView(loaded: Loaded & { s: PublicSession }): PublicSessionView {
    const { s, state, purchase } = loaded;
    const confirming =
      state === "opened" && purchase?.packType && !replaceable(purchase)
        ? { confirming: { code: purchase.packType } }
        : {};
    const { wallet: _paidBy, continuedIn: _never, ...paid } = paidPart(loaded);
    return {
      id: s.id,
      kind: "public",
      state,
      destination: s.depositToken,
      wallet: s.wallet,
      source: s.source,
      packs: s.packs,
      ...paid,
      ...confirming,
      ...(s.pendingSwap && s.ended === "sold" ? { swapPending: s.pendingSwap.signature } : {}),
      ...(s.unverifiedSwap ? { swapUnverified: true as const } : {}),
      ...(s.usdcKeptAt !== null ? { usdcKept: true as const } : {}),
    };
  }

  const viewOf = (loaded: Loaded) =>
    loaded.s.kind === "public"
      ? publicView(loaded as Loaded & { s: PublicSession })
      : windowView(loaded as AppLoaded);

  /** What the app's server reads with its key. Versioned: fields are added, never renamed. */
  function receipt({ s, state, purchase }: AppLoaded) {
    const paid = paidFor(purchase) ? purchase : undefined;
    const sale = saleOf(s);
    const { swap, rehearsedSwap } = paidPart({ s, state, purchase });
    return {
      version: 1,
      id: s.id,
      app: s.app,
      network: deps.network,
      reference: s.reference,
      state,
      wallet: paid?.wallet ?? null,
      openedAt: s.createdAt,
      endedAt: s.endedAt,
      payment:
        paid?.packType && paid.price !== null
          ? {
              pack: paid.packType,
              amount: paid.price.toString(),
              decimals: USDC_DECIMALS,
              mint,
              signature: paid.signature,
            }
          : null,
      card: paid?.card ?? null,
      sale: sale ? { ...sale, decimals: USDC_DECIMALS, mint } : null,
      depositToken: s.depositToken,
      deposit: depositOf({ swap, rehearsedSwap }),
      rehearsalPending: s.rehearsalPending,
      rehearsedSwap,
      swap: swap ?? null,
      ...(s.continuedIn ? { continuedIn: s.continuedIn } : {}),
      claimedAt: s.claimedAt,
    };
  }

  async function judgeSale(
    s: StoredSession,
    purchase: CheckoutPurchase,
    signature: string,
  ): Promise<Refusal | { amount: bigint; slot: bigint | null } | { pending: true }> {
    const card = purchase.card?.address;
    if (!card) return NOT_REVEALED;
    const read = await deps.readSale(signature);
    if (!read) return { pending: true };
    if (read.failed) return refusal(400, "SALE_FAILED", "This sale failed on chain.");
    if (!read.signers.includes(purchase.wallet))
      return refusal(
        400,
        "SALE_NOT_THIS_WALLET",
        "This sale was not signed by the wallet that bought the pack.",
      );
    if (!movesCard(read, card, purchase.wallet))
      return refusal(400, "SALE_NOT_THIS_CARD", "This transaction does not move this checkout's Card.");
    const amount = read.usdcChange[purchase.wallet] ?? 0n;
    if (amount <= 0n) return refusal(400, "SALE_PAID_NOTHING", "This sale paid the wallet no USDC.");
    const payers = Object.entries(read.usdcChange).filter(
      ([owner, change]) => change < 0n && owner !== purchase.wallet,
    );
    if (
      payers.some(([owner]) => !deps.buybackPayers.includes(owner) || !read.signers.includes(owner)) ||
      payers.reduce((paid, [, change]) => paid - change, 0n) < amount
    )
      return refusal(400, "SALE_NOT_FROM_BUYBACK", "Only the vault's buyback may pay for this sale.");
    if (read.blockTime === null)
      return refusal(
        400,
        "SALE_UNDATED",
        "This sale has no time on chain, so it cannot be placed after the checkout opened.",
      );
    if (read.blockTime < s.createdAt / 1000 - CLOCK_SLACK_SECS)
      return refusal(400, "SALE_BEFORE_SESSION", "This sale happened before the checkout opened.");
    return { amount, slot: read.slot ?? null };
  }

  async function open(request: Request) {
    const tooMany = limited(openLimit, request);
    if (tooMany) return tooMany;
    // A sale is checked against the buyback's payers: where none is known, no session could end sold.
    if (deps.buybackPayers.length === 0) return refuse(CHECKOUT_OFF);
    // Only an App's server, with its key, sends a look and its images; anything else is read as small as before.
    const keyed = request.headers.has("authorization");
    const body = await readBody(request, keyed ? MAX_OPEN_BYTES : MAX_BODY_BYTES);
    if (body === "too large") return refuse(keyed ? OPEN_TOO_LARGE : TOO_LARGE);
    if (!body) return refuse(refusal(400, "BAD_REQUEST", "The request is not JSON."));
    if ("destination" in body || "wallet" in body) {
      if ("app" in body || "returnUrl" in body || request.headers.has("authorization"))
        return refuse(
          refusal(
            400,
            "MIXED",
            "A checkout is opened by an App with its key, or by a wallet for a token: not both.",
          ),
        );
      return openPublic(body);
    }
    const app = typeof body.app === "string" ? appOf(body.app) : undefined;
    if (!app) return refuse(refusal(404, "UNKNOWN_APP", "No app is registered with this id."));
    const key = bearer(request);
    if (key === undefined || !keyMatches(app, key)) return refuse(WRONG_KEY);
    if (typeof body.returnUrl !== "string" || !returnAllowed(app, body.returnUrl))
      return refuse(refusal(400, "RETURN_NOT_ALLOWED", "This return address is not one the app registered."));
    const reference = body.reference ?? null;
    if (reference !== null && (typeof reference !== "string" || reference.length > 128))
      return refuse(refusal(400, "BAD_REFERENCE", "reference must be text of at most 128 characters."));
    const looked = lookOf(app, body.look);
    if ("error" in looked) return refuse(refusal(400, "BAD_LOOK", looked.error));
    const s = store.open(
      {
        id: deps.newId(),
        app: app.id,
        reference,
        returnUrl: body.returnUrl,
        packs: app.packs,
        alwaysSell: app.alwaysSell,
        depositToken: app.depositToken ?? null,
        look: looked.look,
      },
      now(),
      looked.images,
    );
    return json(201, { session: windowView(await reloadApp(s.id)) });
  }

  /** Ana's own checkout for a token: her wallet, the token and the Packs offered for it now are fixed at opening. */
  async function openPublic(body: Record<string, unknown>): Promise<Response> {
    if (
      Object.keys(body).some((key) => !["wallet", "source", "page", "revision", "destination"].includes(key))
    )
      return refuse(refusal(400, "BAD_REQUEST", "This checkout only opens a Pack."));
    if (deps.pagesUnavailable || !deps.packsOnSale) return refuse(CHECKOUT_OFF);
    const { wallet } = body;
    const page = typeof body.page === "string" ? deps.published?.(body.page) : undefined;
    if ("page" in body && (!page || body.revision !== page.revision || "destination" in body))
      return refuse(pageChanged);
    const destination = page?.mint ?? body.destination;
    if (destination !== null && (typeof destination !== "string" || !WALLET.test(destination)))
      return refuse(refusal(400, "BAD_DESTINATION", "destination must be a token's mint, or null for USDC."));
    if (typeof wallet !== "string" || !WALLET.test(wallet)) return refuse(BAD_WALLET);
    if (destination === WSOL_MINT)
      return refuse(
        refusal(400, "SOL_NOT_OFFERED", "SOL is not offered as a destination yet: pick USDC or a token."),
      );
    const source = body.source ?? "direct";
    // A page or its button opens a session through the page, which names its own token and Packs.
    if (page ? source !== "button" && source !== "page" : source !== "direct")
      return refuse(refusal(400, "BAD_SOURCE", "Only a direct checkout opens here."));
    const token = destination === mint || destination === NETWORKS.mainnet.usdcMint ? null : destination;
    // A Rip pays USDC for a Pack: nothing is read about the token, which matters only when a Card is sold into it.
    let packs = await deps.packsOnSale();
    if (page) packs = packs.filter((code) => page.packs.includes(code));
    if (
      page
        ? deps.published?.(String(body.page))?.revision !== page.revision
        : deps.customized?.(token ?? NETWORKS.mainnet.usdcMint)
    )
      return refuse(pageChanged);
    if (packs.length === 0) return refuse(refusal(409, "NO_PACKS", "No Packs are on sale right now."));
    const secret = randomBytes(32).toString("hex");
    const s = store.openPublic(
      {
        id: deps.newId(),
        wallet,
        destination: token,
        source: source as PublicSession["source"],
        page: page ? { id: String(body.page), revision: page.revision } : undefined,
        packs,
        secretHash: sha256(secret),
      },
      now(),
    );
    const loaded = await load(s.id);
    if (!loaded) throw new Error(`checkout session ${s.id} is gone after a write`);
    return json(201, { session: viewOf(loaded), secret });
  }

  /**
   * The checkout a Card was bought through, for anyone viewing it, from its newest Purchase: a Card sold back and pulled
   * again elsewhere has the newer Purchase's. Null from Kasor's own Packs; `token` null from a USDC checkout.
   */
  async function cardOrigin(card: string): Promise<Response> {
    if (!WALLET.test(card)) return refuse(refusal(400, "BAD_CARD", "That is not a Card's address."));
    const purchase = await deps.purchaseWithCard(card);
    const s = purchase ? store.publicOfPurchase(purchase) : undefined;
    const origin: CardOrigin | null = s
      ? { card, session: s.id, token: s.depositToken, page: s.page?.id ?? null }
      : null;
    return json(200, { origin });
  }

  /** A wallet's own checkouts that hold a paid Pack and wait for a step: the way back on another device. */
  async function ofWallet(request: Request): Promise<Response> {
    const wallet = new URL(request.url).searchParams.get("wallet") ?? "";
    if (!WALLET.test(wallet)) return refuse(BAD_WALLET);
    const sessions: PublicSessionView[] = [];
    for (const s of store.publicOf(wallet)) {
      if (sessions.length === RECOVERY_LIST) break;
      const purchase = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
      if (purchase?.wallet !== wallet) continue;
      const state = stateOf(s, purchase);
      const waitsForSwap =
        state === "sold" &&
        s.depositToken !== null &&
        !s.swap &&
        !s.rehearsedSwap &&
        !s.unverifiedSwap &&
        s.usdcKeptAt === null &&
        (s.rehearsalPending || deps.swaps !== undefined);
      const paying = purchase.payment === "accepted";
      if (state !== "paid" && state !== "revealed" && !paying && !waitsForSwap) continue;
      sessions.push(publicView({ s, purchase, state }));
    }
    return json(200, { sessions });
  }

  /** The token page each of a wallet's Cards was bought on: the Card's screen remembers it on any device. */
  async function cardsOf(request: Request): Promise<Response> {
    const wallet = new URL(request.url).searchParams.get("wallet") ?? "";
    if (!WALLET.test(wallet)) return refuse(BAD_WALLET);
    const sessions = store.purchasedOf(wallet);
    const purchases = await Promise.all(
      sessions.map((s) => (s.purchaseId ? deps.purchaseOf(s.purchaseId) : undefined)),
    );
    const cards: CardOrigin[] = sessions.flatMap((s, i) => {
      const purchase = purchases[i];
      if (purchase?.wallet !== wallet || !paidFor(purchase) || !purchase.card) return [];
      return [
        { card: purchase.card.address, session: s.id, token: s.depositToken, page: s.page?.id ?? null },
      ];
    });
    return json(200, { cards });
  }

  type Swappable = Loaded & {
    s: PublicSession & { saleAmount: bigint; depositToken: string };
    swaps: CheckoutSwaps;
    chain: ChainAttempts;
  };

  /** The sold checkout a swap is asked of: the Player's own, with its secret, sold, with a token to swap into and none swapped. */
  async function swappable(id: string, secret: unknown): Promise<Swappable | Response> {
    const found = await load(id);
    if (found?.s.kind !== "public") return refuse(NOT_FOUND);
    const s = found.s;
    if (!secretMatches(s, secret)) return refuse(WRONG_SECRET);
    if (found.state !== "sold" || s.saleAmount === null) return refuse(NOT_SOLD);
    if (!s.depositToken) return refuse(NO_DEPOSIT_TOKEN);
    const { swaps, chain } = deps;
    if (!swaps || !chain)
      return refuse(
        refusal(409, "SWAPS_OFF", "Swaps do not run on this network: the USDC stays in the wallet."),
      );
    if (s.swap) return refuse(SWAPPED);
    if (s.unverifiedSwap)
      return refuse(
        refusal(409, "SWAP_UNVERIFIED", "A swap of this sale landed and is being checked by Kasor."),
      );
    const { saleAmount, depositToken } = s;
    return { ...found, s: { ...s, saleAmount, depositToken }, swaps, chain };
  }

  /** Check before issuing and again after approval. An already sent attempt must be reconciled first. */
  async function swapBlocked({ s, swaps }: Swappable): Promise<Response | undefined> {
    const usdc = s.saleAmount;
    const funds = await swaps.balance(s.wallet).catch(() => undefined);
    if (funds === undefined)
      return refuse(
        refusal(503, "BALANCE_UNAVAILABLE", "Could not check the USDC in your wallet. Try again."),
      );
    if (funds < usdc)
      return refuse(
        refusal(
          409,
          "SALE_FUNDS_SHORT",
          "Your wallet no longer holds the full sale amount. No swap was made.",
        ),
      );
    return undefined;
  }

  async function swapQuote(id: string, secret: unknown): Promise<Response> {
    const found = await swappable(id, secret);
    if (found instanceof Response) return found;
    const { s, swaps, chain } = found;
    if (s.pendingSwap) return refuse(SWAP_PENDING);
    const usdc = s.saleAmount;
    const blocked = await swapBlocked(found);
    if (blocked) return blocked;
    const issuedAt = now();
    let issued: Awaited<ReturnType<CheckoutSwaps["issue"]>>;
    try {
      issued = await swaps.issue({ wallet: s.wallet, mint: s.depositToken, usdc });
    } catch (error) {
      return refuse(error instanceof SwapRefused ? refusal(503, "NO_SWAP", error.message) : NO_SWAP);
    }
    const messageHash = messageHashOf(issued.transaction);
    if (!messageHash) return refuse(NO_SWAP);
    const terms = {
      messageHash,
      validUntil: issued.validUntil,
      inAmount: usdc,
      minOut: issued.minOut,
      issuedAt,
    };
    const height = await chain.blockHeight().catch(() => undefined);
    if (height === undefined) return refuse(NO_SWAP);
    const remaining = Math.floor((issuedAt + SWAP_LIFETIME_MS - now()) / 1000);
    const validForSecs = Math.min(remaining, secondsOfBlocks(issued.validUntil - height));
    if (validForSecs <= 0) return refuse(SWAP_EXPIRED);
    if (!store.issueSwap(s, terms, now())) return swapQuote(id, secret);
    return json(200, {
      transaction: Buffer.from(issued.transaction).toString("base64"),
      quote: {
        inAmount: usdc.toString(),
        outAmount: issued.outAmount.toString(),
        minOut: issued.minOut.toString(),
        validUntil: issued.validUntil.toString(),
        impact: issued.impact,
        feeLamports: issued.feeLamports,
        validForSecs,
      },
      session: viewOf(await reload(id)),
    });
  }

  /** Ana's signed swap: only the message Kasor issued, signed by her wallet, kept before it is sent. */
  async function sendSwap(id: string, secret: unknown, signed: unknown): Promise<Response> {
    if (typeof signed !== "string" || signed.length > MAX_BODY_BYTES)
      return refuse(refusal(400, "BAD_REQUEST", "signedTransaction must be the signed swap, in base64."));
    const found = await swappable(id, secret);
    if (found instanceof Response) return found;
    const { s, swaps, chain } = found;
    const bytes = new Uint8Array(Buffer.from(signed, "base64"));
    const proof = await signedByWallet(bytes, s.wallet);
    if (!proof)
      return refuse(refusal(400, "NOT_SIGNED", "The swap is not signed by this checkout's wallet."));
    if (s.pendingSwap?.signature === proof.signature)
      return json(202, { code: "SWAP_SENT", session: viewOf(found) });
    if (s.pendingSwap) return refuse(SWAP_PENDING);
    const issued = s.issuedSwap;
    if (!issued || issued.sale || issued.messageHash !== proof.messageHash)
      return refuse(
        refusal(
          400,
          "SWAP_NOT_ISSUED",
          "This is not the swap Kasor issued for this sale. Ask for a fresh quote.",
        ),
      );
    const blocked = await swapBlocked(found);
    if (blocked) return blocked;
    let height: bigint;
    try {
      height = await chain.blockHeight();
    } catch {
      return refuse(
        refusal(503, "CHAIN_UNREACHABLE", "The chain can't be read right now. Try again in a moment."),
      );
    }
    if (height > issued.validUntil || now() - issued.issuedAt >= SWAP_LIFETIME_MS)
      return refuse(SWAP_EXPIRED);
    if (store.signatureUsed(proof.signature))
      return refuse(refusal(409, "SWAP_USED", "This transaction is another checkout's."));
    const attempt = { signature: proof.signature, validUntil: issued.validUntil, bytes: signed };
    if (!store.swapSent(s, attempt, now())) return sendSwap(id, secret, signed);
    await swaps.send(bytes).catch(() => undefined);
    // Drawn from the stored row: a read through `load` would settle the swap, and send it again, at once.
    return json(202, { code: "SWAP_SENT", session: viewOf({ ...found, s: store.get(id) as PublicSession }) });
  }

  type Sale = Loaded & {
    s: PublicSession & { depositToken: string };
    card: string;
    issueSale: NonNullable<CheckoutSwaps["issueSale"]>;
    swaps: CheckoutSwaps;
    chain: ChainAttempts;
  };

  /** The Player's own token checkout whose Card may be sold and swapped in one transaction now. */
  async function saleWithSwap(found: Loaded | undefined, secret: unknown): Promise<Sale | Response> {
    if (found?.s.kind !== "public") return refuse(NOT_FOUND);
    const { s, state, purchase } = found;
    if (!secretMatches(s, secret)) return refuse(WRONG_SECRET);
    if (s.unverifiedSwap && s.ended !== "sold") return refuse(SALE_UNVERIFIED);
    if (!sellable(s)) return refuse(ENDED);
    if ((state !== "revealed" && state !== "kept") || !purchase?.card) return refuse(NOT_REVEALED);
    if (!s.depositToken) return refuse(NO_DEPOSIT_TOKEN);
    const { swaps, chain } = deps;
    if (!swaps?.issueSale || !chain) return refuse(SALE_SWAP_UNFIT);
    // A kept Card sold back and pulled again belongs to its newer Purchase's checkout, not to this one.
    if (state === "kept") {
      const newest = await deps.purchaseWithCard(purchase.card.address);
      if (newest !== undefined && newest !== s.purchaseId) return refuse(ENDED);
    }
    const { depositToken } = s;
    return {
      ...found,
      s: { ...s, depositToken },
      card: purchase.card.address,
      issueSale: swaps.issueSale,
      swaps,
      chain,
    };
  }

  /** Builds the sale and its swap as one transaction for Ana to sign: nothing is sold until she does. */
  async function sellQuote(id: string, secret: unknown): Promise<Response> {
    const found = await saleWithSwap(await load(id), secret);
    if (found instanceof Response) return found;
    const { s, chain } = found;
    if (s.pendingSale || s.pendingSwap) return refuse(SALE_ON_ITS_WAY);
    const issuedAt = now();
    let issued: Awaited<ReturnType<Sale["issueSale"]>>;
    try {
      issued = await found.issueSale({ wallet: s.wallet, card: found.card, mint: s.depositToken });
    } catch (error) {
      if (error instanceof SaleSwapUnfit) return refuse(SALE_SWAP_UNFIT);
      return refuse(error instanceof SwapRefused ? refusal(503, "NO_SWAP", error.message) : NO_SWAP);
    }
    const messageHash = messageHashOf(issued.transaction);
    const height = await chain.blockHeight().catch(() => undefined);
    if (!messageHash || height === undefined) return refuse(NO_SWAP);
    const validForSecs = Math.min(
      Math.floor((issuedAt + SWAP_LIFETIME_MS - now()) / 1000),
      secondsOfBlocks(issued.validUntil - height),
      Math.floor(issued.quoteExpiresAt - now() / 1000),
    );
    if (!(validForSecs > 0)) return refuse(SWAP_EXPIRED);
    const terms = {
      messageHash,
      validUntil: issued.validUntil,
      inAmount: issued.sale,
      minOut: issued.minOut,
      issuedAt,
      sale: { quoteExpiresAt: issued.quoteExpiresAt },
    };
    if (!store.issueSaleSwap(s, terms, now())) return sellQuote(id, secret);
    return json(200, {
      transaction: Buffer.from(issued.transaction).toString("base64"),
      quote: {
        inAmount: issued.sale.toString(),
        outAmount: issued.outAmount.toString(),
        minOut: issued.minOut.toString(),
        validUntil: issued.validUntil.toString(),
        impact: issued.impact,
        feeLamports: issued.feeLamports,
        validForSecs,
      },
      session: viewOf(await reload(id)),
    });
  }

  /** Ana's signed sale-with-swap: only the message Kasor issued, signed by her wallet, kept before it is sent. */
  async function sendSale(id: string, secret: unknown, signed: unknown): Promise<Response> {
    if (typeof signed !== "string" || signed.length > MAX_BODY_BYTES)
      return refuse(refusal(400, "BAD_REQUEST", "signedTransaction must be the signed sale, in base64."));
    const loaded = await load(id);
    const bytes = new Uint8Array(Buffer.from(signed, "base64"));
    const wallet = loaded?.s.kind === "public" ? loaded.s.wallet : undefined;
    const proof = wallet ? await signedByWallet(bytes, wallet) : undefined;
    // Asked again after it was kept, or after it landed: the same answer, never a second send.
    if (loaded?.s.kind === "public" && proof && secretMatches(loaded.s, secret)) {
      if (loaded.s.pendingSwap?.signature === proof.signature)
        return json(202, { code: "SALE_SENT", session: viewOf(loaded) });
      if (loaded.s.ended === "sold" && loaded.s.saleSignature === proof.signature)
        return json(200, { session: viewOf(loaded) });
    }
    const found = await saleWithSwap(loaded, secret);
    if (found instanceof Response) return found;
    const { s, swaps, chain } = found;
    if (!proof)
      return refuse(refusal(400, "NOT_SIGNED", "The sale is not signed by this checkout's wallet."));
    if (s.pendingSale || s.pendingSwap) return refuse(SALE_ON_ITS_WAY);
    const issued = s.issuedSwap;
    if (!issued?.sale || issued.messageHash !== proof.messageHash)
      return refuse(
        refusal(
          400,
          "SALE_NOT_ISSUED",
          "This is not the sale Kasor built for this Card. Ask for a fresh quote.",
        ),
      );
    let height: bigint;
    try {
      height = await chain.blockHeight();
    } catch {
      return refuse(
        refusal(503, "CHAIN_UNREACHABLE", "The chain can't be read right now. Try again in a moment."),
      );
    }
    if (
      height > issued.validUntil ||
      now() - issued.issuedAt >= SWAP_LIFETIME_MS ||
      !(now() / 1000 < issued.sale.quoteExpiresAt)
    )
      return refuse(SWAP_EXPIRED);
    if (store.signatureUsed(proof.signature))
      return refuse(refusal(409, "SALE_USED", "This transaction is another checkout's."));
    const attempt = { signature: proof.signature, validUntil: issued.validUntil, bytes: signed };
    if (!store.saleSwapSent(s, attempt, now())) return sendSale(id, secret, signed);
    await swaps.send(bytes).catch(() => undefined);
    // Drawn from the stored row: a read through `load` would settle it, and send it again, at once.
    return json(202, { code: "SALE_SENT", session: viewOf({ ...found, s: store.get(id) as PublicSession }) });
  }

  async function reportSold(
    id: string,
    signature: unknown,
    secret: unknown,
    sellFor: unknown,
  ): Promise<Response> {
    if (typeof signature !== "string" || !SIGNATURE.test(signature))
      return refuse(refusal(400, "BAD_REQUEST", "signature must be the sale's transaction signature."));
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state, purchase } = found;
    // A public checkout is found by its wallet, which anyone can name: a reported sale would hold off Keep.
    if (s.kind === "public" && !secretMatches(s, secret)) return refuse(WRONG_SECRET);
    if (s.ended === "sold" && s.saleSignature === signature) return json(200, { session: viewOf(found) });
    if (s.unverifiedSwap && s.ended !== "sold") return refuse(SALE_UNVERIFIED);
    if (!sellable(s)) return refuse(ENDED);
    if (saleSwapPending(s)) return refuse(SALE_ON_ITS_WAY);
    if ((state !== "revealed" && state !== "kept") || !purchase) return refuse(NOT_REVEALED);
    // A kept Card sold back and pulled again belongs to its newer Purchase's checkout, not to this one.
    if (state === "kept" && purchase.card) {
      const newest = await deps.purchaseWithCard(purchase.card.address);
      if (newest !== undefined && newest !== s.purchaseId) return refuse(ENDED);
    }
    if (s.kind === "public" && s.pendingSale && s.pendingSale.signature !== signature)
      return refuse(refusal(409, "SALE_PENDING", "A sale of this Card is on its way."));
    const used = refusal(409, "SALE_USED", "This transaction already ended another checkout.");
    if (store.signatureUsed(signature)) return refuse(used);
    const judged = await judgeSale(s, purchase, signature);
    if ("code" in judged) return refuse(judged);
    const attempt =
      "pending" in judged && s.pendingSale?.signature !== signature
        ? await saleAttempt(signature)
        : undefined;
    const forToken =
      s.kind === "app" ||
      (s.pendingSale?.signature === signature ? !!s.pendingSale.forToken : sellFor === "token");
    if (!s.purchaseId || !sameReveal(purchase, await deps.purchaseOf(s.purchaseId)))
      return refuse(NOT_REVEALED);
    if ("pending" in judged) {
      if (attempt && !store.saleReported(s, attempt, now(), forToken))
        return reportSold(id, signature, secret, sellFor);
      return json(202, {
        code: "SALE_PENDING",
        error: "The sale is not on chain yet. It is checked again on every read.",
        session: viewOf(await reload(id)),
      });
    }
    if (!store.end(s, "sold", now(), { signature, amount: judged.amount, slot: judged.slot, forToken }))
      return store.signatureUsed(signature) ? refuse(used) : reportSold(id, signature, secret, sellFor);
    return json(200, { session: viewOf(await reload(id)) });
  }

  /** Ana keeps her sale's USDC: it is no longer listed as waiting for a swap, and she can still ask for one later. */
  async function keepUsdc(id: string, secret: unknown): Promise<Response> {
    const found = await load(id);
    if (found?.s.kind !== "public") return refuse(NOT_FOUND);
    const { s } = found;
    if (!secretMatches(s, secret)) return refuse(WRONG_SECRET);
    if (found.state !== "sold" || s.saleAmount === null) return refuse(NOT_SOLD);
    if (s.swap) return refuse(SWAPPED);
    if (s.pendingSwap) return refuse(SWAP_PENDING);
    if (s.usdcKeptAt === null && !store.usdcKept(s, now())) return keepUsdc(id, secret);
    return json(200, { session: viewOf(await reload(id)) });
  }

  async function keep(id: string, secret: unknown): Promise<Response> {
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state } = found;
    // Ana's checkout is found by her wallet, which anyone can name: ending it takes the secret she was handed.
    if (s.kind === "public" && !secretMatches(s, secret)) return refuse(WRONG_SECRET);
    if (s.ended === "kept") return json(200, { session: viewOf(found) });
    if (s.ended) return refuse(ENDED);
    if (s.kind === "app" && s.alwaysSell)
      return refuse(refusal(409, "KEEP_NOT_OFFERED", "This app always sells the Card."));
    if (state !== "revealed") return refuse(NOT_REVEALED);
    if (s.unverifiedSwap) return refuse(SALE_UNVERIFIED);
    if (s.pendingSale || s.pendingSwap) return refuse(SALE_ON_ITS_WAY);
    if (!store.end(s, "kept", now())) return keep(id, secret);
    return json(200, { session: viewOf(await reload(id)) });
  }

  async function waiting(id: string, request: Request): Promise<Response> {
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    const wallet = new URL(request.url).searchParams.get("wallet") ?? "";
    if (!WALLET.test(wallet)) return refuse(refusal(400, "BAD_REQUEST", "wallet is required."));
    const list = [];
    for (const earlier of store.unfinished(found.app.id, now() - WAITING_FOR_MS)) {
      if (earlier.id === id) continue;
      const loaded = await loadApp(earlier.id);
      if (!loaded || loaded.app.id !== found.app.id || loaded.purchase?.wallet !== wallet) continue;
      if (loaded.state !== "paid" && loaded.state !== "revealed") continue;
      list.push({ id: earlier.id, state: loaded.state, card: loaded.purchase.card ?? undefined });
    }
    return json(200, { waiting: list });
  }

  async function continueInto(id: string, into: unknown): Promise<Response> {
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    const target = await loadApp(into);
    const notWaiting = refusal(409, "NOT_WAITING", "That checkout has no paid pack waiting in this app.");
    if (!target || target.app.id !== found.app.id || target.s.id === id) return refuse(notWaiting);
    if (target.state !== "paid" && target.state !== "revealed") return refuse(notWaiting);
    if (found.s.continuedIn === target.s.id) return json(200, { session: windowView(found) });
    if (found.s.ended) return refuse(ENDED);
    if (found.purchase?.payment === "accepted" || paidFor(found.purchase))
      return refuse(refusal(409, "SESSION_PAID", "This checkout has its own pack."));
    if (!store.continuedIn(found.s, target.s.id, now())) return continueInto(id, into);
    return json(200, { session: windowView(await reloadApp(id)) });
  }

  /** An amount of USDC in the session's token: the App's deposit token, or the token a Player's own checkout buys. */
  async function depositToken(id: string, request: Request): Promise<Response> {
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const token = found.s.depositToken;
    if (!token) return refuse(NO_DEPOSIT_TOKEN);
    const amount = new URL(request.url).searchParams.get("amount") ?? "";
    if (!/^\d{1,12}$/.test(amount) || BigInt(amount) > MAX_QUOTE_USDC)
      return refuse(
        refusal(400, "BAD_REQUEST", "amount must be whole USDC base units, at most 100,000 USDC."),
      );
    const quote = deps.depositQuote();
    if (!quote) return refuse(refusal(503, "PRICES_OFF", "Token prices can't be read on this server."));
    try {
      return json(200, { quote: await quote(token, BigInt(amount)) });
    } catch {
      return refuse(
        refusal(503, "PRICES_OFF", "Token prices can't be read right now. Try again in a minute."),
      );
    }
  }

  /** The window's report of the sale's USDC swapped into the app's deposit token: kept only as the chain shows it. */
  async function reportSwap(id: string, signature: unknown): Promise<Response> {
    if (typeof signature !== "string" || !SIGNATURE.test(signature))
      return refuse(refusal(400, "BAD_REQUEST", "signature must be the swap's transaction signature."));
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state, purchase } = found;
    if (s.swap?.signature === signature) return json(200, { session: windowView(found) });
    if (s.swap) return refuse(SWAPPED);
    if (state !== "sold" || !purchase || s.saleAmount === null || s.endedAt === null) return refuse(NOT_SOLD);
    if (!s.depositToken) return refuse(NO_DEPOSIT_TOKEN);
    // A session whose swap the server issued settles it from that swap alone.
    if (s.issuedSwap || s.pendingSwap || s.unverifiedSwap)
      return refuse(refusal(409, "SWAP_ISSUED", "This checkout's swap is the one Kasor issued."));
    const used = refusal(409, "SWAP_USED", "This transaction is another checkout's.");
    if (store.signatureUsed(signature)) return refuse(used);
    const read = await deps.readSwap(signature, { wallet: purchase.wallet, mint: s.depositToken });
    if (!read)
      return json(202, {
        code: "SWAP_PENDING",
        error: "The swap is not on chain yet. Report it again in a moment.",
        session: windowView(found),
      });
    const no = (code: string, words: string) => refuse(refusal(400, code, words));
    if (read === "invalid") return no("SWAP_FAILED", "The finalized token balances are inconsistent.");
    if (read.failed) return no("SWAP_FAILED", "This swap failed on chain.");
    if (!read.signers.includes(purchase.wallet))
      return no("SWAP_NOT_THIS_WALLET", "This swap was not signed by the wallet that sold the Card.");
    // The window swaps the whole sale, exactly: anything else is another swap of the same wallet.
    if (-read.usdcChange !== s.saleAmount)
      return no("SWAP_NOT_THE_SALE", "This swap did not spend the sale's USDC.");
    if (read.received <= 0n) return no("SWAP_PAID_NOTHING", "This swap paid the wallet none of the token.");
    if (read.blockTime === null)
      return no("SWAP_UNDATED", "This swap has no time on chain, so it cannot be placed after the sale.");
    if (read.blockTime < s.endedAt / 1000 - CLOCK_SLACK_SECS)
      return no("SWAP_BEFORE_SALE", "This swap happened before the Card was sold.");
    if (s.saleSlot !== null && (read.slot == null || read.slot <= s.saleSlot))
      return no("SWAP_BEFORE_SALE", "This swap happened before the Card was sold.");
    const swap = { signature, mint: s.depositToken, amount: read.received, decimals: read.decimals };
    if (!store.swapped(s, swap, now()))
      return store.signatureUsed(signature) ? refuse(used) : reportSwap(id, signature);
    return json(200, { session: windowView(await reloadApp(id)) });
  }

  /** The paid rips of one app, or of every app, newest first: each with its pack, its Pack Fee and the app's share. */
  async function record(appId?: string): Promise<RipRecord[]> {
    const rows: RipRecord[] = [];
    for (const s of store.withPurchase(appId)) {
      const purchase = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
      if (!paidFor(purchase) || purchase.price === null) continue;
      // A rip bound before the fee record carries no rate: it owes nothing.
      const packFeeBps = s.packFeeBps;
      if (packFeeBps === null) continue;
      const fee = feeOf(purchase.price, packFeeBps);
      rows.push({
        app: s.app,
        session: s.id,
        openedAt: s.createdAt,
        reference: s.reference,
        wallet: purchase.wallet,
        pack: purchase.packType,
        price: purchase.price.toString(),
        paymentSignature: purchase.signature,
        packFeeBps,
        packFee: fee.packFee.toString(),
        share: owedOf(fee, s.ended === "sold").toString(),
        state: stateOf(s, purchase),
      });
    }
    return rows;
  }

  /**
   * The packs reserved from published token pages, paid for and delivered, newest first: each with the share its
   * page's owner is owed, the rip's part and, once the Card is sold through the checkout, the sale's. A payment still
   * unproven or a pack refunded owes nothing.
   */
  async function ownerRecord(owner?: string): Promise<OwnerRipRecord[]> {
    const rows: OwnerRipRecord[] = [];
    for (const { session: s, purchase: purchaseId, boundAt, fee } of store.ownerFees(owner)) {
      const purchase = await deps.purchaseOf(purchaseId);
      if (purchase?.payment !== "paid" || !purchase.delivered || purchase.price === null) continue;
      if (!fee || !s.page || s.source === "direct") continue;
      const sold = s.ended === "sold" && !!s.saleSignature && s.purchaseId === purchaseId;
      const owed = feeOf(purchase.price, fee.packFeeBps, PAGE_OWNER_SHARE_BPS);
      rows.push({
        owner: fee.owner,
        page: s.page.id,
        source: s.source,
        session: s.id,
        purchase: purchaseId,
        openedAt: s.createdAt,
        reservedAt: purchase.createdAt ?? boundAt,
        wallet: purchase.wallet,
        pack: purchase.packType,
        price: purchase.price.toString(),
        paymentSignature: purchase.signature,
        saleSignature: sold ? s.saleSignature : null,
        packFeeBps: fee.packFeeBps,
        packFee: owed.packFee.toString(),
        share: owedOf(owed, sold).toString(),
        state: stateOf(s, purchase),
      });
    }
    return rows;
  }

  async function rips(request: Request): Promise<Response> {
    const app = appOf(new URL(request.url).searchParams.get("app") ?? "");
    const key = bearer(request);
    if (!app || key === undefined || !keyMatches(app, key)) return refuse(WRONG_KEY);
    const list = await record(app.id);
    const share = list.reduce((sum, r) => sum + BigInt(r.share), 0n);
    return json(200, { app: app.id, rips: list, share: share.toString(), decimals: USDC_DECIMALS });
  }

  async function forApp(id: string, request: Request): Promise<AppLoaded | Response> {
    const key = bearer(request);
    if (!key) return refuse(WRONG_KEY);
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    // Another app's key is refused as a wrong one: it learns nothing about whose session this is.
    if (!keyMatches(found.app, key)) return refuse(WRONG_KEY);
    return found;
  }

  async function claim(id: string, request: Request): Promise<Response> {
    const found = await forApp(id, request);
    if (found instanceof Response) return found;
    if (found.s.claimedAt !== null)
      return refuse(refusal(409, "ALREADY_CLAIMED", "This session was claimed before."), {
        receipt: receipt(found),
      });
    if (found.state !== "sold")
      return refuse(refusal(409, "NOT_SOLD", "Only a sold session can be claimed."), {
        receipt: receipt(found),
      });
    if (found.s.rehearsalPending) return refuse(SWAP_PENDING);
    if (!store.claim(found.s, now())) return claim(id, request);
    return json(200, { receipt: receipt(await reloadApp(id)) });
  }

  const pageChanged = refusal(
    409,
    "PAGE_CHANGED",
    "This community page changed or is unavailable. Open its link again.",
  );
  const stillPublished = (s: StoredSession) => {
    if (s.kind === "app") return true;
    if (!s.page) return !deps.customized?.(s.depositToken ?? NETWORKS.mainnet.usdcMint);
    const page = deps.published?.(s.page.id);
    return (
      page?.revision === s.page.revision &&
      (page.mint === NETWORKS.mainnet.usdcMint ? null : page.mint) === s.depositToken
    );
  };
  /** Asked by the pack route before it reserves a pack for a checkout: nothing is reserved when it refuses. */
  async function beforeReserve(
    id: unknown,
    packType: unknown,
    wallet: unknown,
  ): Promise<Refusal | undefined> {
    const found = await load(id);
    if (!found) return NOT_FOUND;
    const { s, purchase } = found;
    if (s.ended) return ENDED;
    if (s.kind === "public" && wallet !== s.wallet)
      return refusal(403, "NOT_THIS_WALLET", "This checkout was opened for another wallet.");
    const refused = await checkOffer(s, packType);
    if (refused) return refused;
    if (!stillPublished(s)) return pageChanged;
    if (purchase?.payment === "accepted")
      return refusal(409, "SESSION_PAYING", "This checkout's payment is on its way.");
    if (paidFor(purchase)) return refusal(409, "SESSION_PAID", "This checkout's pack is already paid for.");
    return undefined;
  }

  /** An App's Packs are its own; a Player's are read again, as a Pack may have left the sale. */
  async function checkOffer(s: StoredSession, pack: unknown): Promise<Refusal | undefined> {
    if (s.kind === "public" && deps.pagesUnavailable) return CHECKOUT_OFF;
    const unavailable = refusal(400, "PACK_NOT_OFFERED", "This checkout does not offer this pack.");
    if (typeof pack !== "string" || !s.packs.includes(pack)) return unavailable;
    if (s.kind === "app") return undefined;
    return (await deps.packsOnSale?.())?.includes(pack) ? undefined : unavailable;
  }

  /**
   * Records the purchase the pack route reserved as this session's pack. A purchase this request did not create (a
   * replayed attempt) is taken only if it is already the session's. The session keeps one live purchase: it takes a
   * new one only in place of one that can no longer be paid.
   */
  async function bindPurchase(
    id: string,
    purchaseId: string,
    created: boolean,
    packType: unknown,
  ): Promise<Refusal | undefined> {
    const s = ID.test(id) ? store.get(id) : undefined;
    if (!s) return NOT_FOUND;
    const purchase = await deps.purchaseOf(purchaseId);
    // A replayed attempt answers with the pack first asked for, which need not be the one asked for now.
    if (!purchase || purchase.packType !== packType)
      return refusal(409, "NOT_THIS_PACK", "This reservation is for another pack.");
    if (s.purchaseId === purchaseId) return undefined;
    if (!created)
      return refusal(409, "NOT_THIS_CHECKOUT", "This reservation was not made for this checkout.");
    if (s.kind === "public" && purchase.wallet !== s.wallet)
      return refusal(403, "NOT_THIS_WALLET", "This checkout was opened for another wallet.");
    const refused = await checkOffer(s, packType);
    if (refused) return refused;
    const held = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
    if (!replaceable(held))
      return refusal(409, "SESSION_HOLDS_A_PACK", "This checkout holds a pack that may still be paid for.");
    if (!stillPublished(s)) return pageChanged;
    // The owner is the page's at this reservation: a page unpublished or taken over later changes nothing recorded.
    const owner = s.kind === "public" && s.page ? deps.published?.(s.page.id)?.owner : undefined;
    const fee =
      s.kind === "app" ? { packFeeBps: PACK_FEE_BPS } : owner ? { packFeeBps: PACK_FEE_BPS, owner } : null;
    if (store.bind(s, purchaseId, fee, now())) return undefined;
    const current = store.get(id);
    if (current && current.revision !== s.revision && current.purchaseId !== purchaseId)
      return bindPurchase(id, purchaseId, created, packType);
    return current?.purchaseId === purchaseId
      ? undefined
      : refusal(409, "NOT_THIS_CHECKOUT", "This reservation belongs to another checkout.");
  }

  return {
    beforeReserve,
    bindPurchase,
    record,
    ownerRecord,
    async handle(request: Request): Promise<Response> {
      const parts = new URL(request.url).pathname.split("/").filter(Boolean);
      if (request.method === "GET" && new URL(request.url).pathname === "/api/checkout/discovery") {
        return (
          limited(readLimit, request) ??
          json(200, { mostOpened: await rankings.get(deps.network, mostOpened) })
        );
      }
      const card = CARD_ORIGIN_PATH.exec(new URL(request.url).pathname)?.[1];
      if (card !== undefined) {
        if (request.method !== "GET") return refuse(refusal(405, "METHOD", "Use GET."));
        return limited(readLimit, request) ?? cardOrigin(card);
      }
      if (parts[0] === "api" && parts[1] === "checkout" && parts[2] === "rips" && parts.length === 3) {
        if (request.method !== "GET") return refuse(refusal(405, "METHOD", "Use GET."));
        return limited(readLimit, request) ?? rips(request);
      }
      if (parts[0] === "api" && parts[1] === "checkout" && parts[2] === "cards" && parts.length === 3) {
        if (request.method !== "GET") return refuse(refusal(405, "METHOD", "Use GET."));
        return limited(readLimit, request) ?? cardsOf(request);
      }
      if (parts[0] !== "api" || parts[1] !== "checkout" || parts[2] !== "sessions" || parts.length > 5)
        return refuse(refusal(404, "NOT_FOUND", "Not found."));
      const [id, action] = [parts[3], parts[4]];
      const get = request.method === "GET";
      if (!id) {
        if (request.method === "POST") return open(request);
        if (get) return limited(readLimit, request) ?? ofWallet(request);
        return refuse(refusal(405, "METHOD", "Use POST."));
      }
      const tooMany = limited(get ? readLimit : changeLimit, request);
      if (tooMany) return tooMany;
      if (get && !action) {
        const found = await load(id);
        return found ? json(200, { session: viewOf(found) }) : refuse(NOT_FOUND);
      }
      if (get && action === "waiting") return waiting(id, request);
      if (get && action === "deposit-token") return depositToken(id, request);
      if (get && action === "result") {
        const found = await forApp(id, request);
        return found instanceof Response ? found : json(200, { receipt: receipt(found) });
      }
      if (request.method === "POST") {
        if (action === "sold") {
          const body = await readJson(request);
          return reportSold(id, body?.signature, body?.secret, body?.sellFor);
        }
        if (action === "keep") return keep(id, (await readJson(request))?.secret);
        if (action === "keep-usdc") return keepUsdc(id, (await readJson(request))?.secret);
        if (action === "sell-quote") return sellQuote(id, (await readJson(request))?.secret);
        if (action === "sell") {
          const body = await readJson(request);
          return sendSale(id, body?.secret, body?.signedTransaction);
        }
        if (action === "swap-quote") return swapQuote(id, (await readJson(request))?.secret);
        if (action === "swap") {
          const body = await readJson(request);
          return sendSwap(id, body?.secret, body?.signedTransaction);
        }
        if (action === "swapped") return reportSwap(id, (await readJson(request))?.signature);
        if (action === "continue") return continueInto(id, (await readJson(request))?.into);
        if (action === "claim") return claim(id, request);
      }
      return refuse(refusal(404, "NOT_FOUND", "Not found."));
    },
  };
}
