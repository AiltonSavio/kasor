import { createHash, randomBytes } from "node:crypto";
import { colorsProblem, IMAGE_FIELDS, LOOK_VALUES, readLook } from "@kasor/checkout";
import type {
  CardOrigin,
  CardPull,
  DepositQuote,
  PublicSessionView,
  SessionState,
  WindowSession,
} from "@/lib/checkout/session";
import { depositOf, rehearsedSwap } from "@/lib/checkout/swapMode";
import { NETWORKS, type Network } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { inGroups } from "@/lib/inGroups";
import { USDC_DECIMALS } from "@/lib/money";
import type { PackStuck } from "@/lib/packWait";
import { pagePacks } from "@/lib/tokenPack/community";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { definiteCache } from "@/server/definiteCache";
import type { Hold } from "@/server/purchases/store";
import type { WalletAction, WalletProof } from "@/server/walletProof";
import { type CheckoutApp, returnAllowed } from "./apps";
import { feeOf, owedOf, PACK_FEE_BPS, PAGE_OWNER_SHARE_BPS } from "./fees";
import { changed, contextOf, differs, revoked } from "./issueContext";
import {
  issuedTransactions,
  NOT_REVEALED,
  SALE_ON_ITS_WAY,
  SALE_SWAP_UNFIT,
  type SaleWithSwap,
  SWAP_PENDING,
  type SwapAttempt,
  type Swappable,
} from "./issuedTransaction";
import type { SolCheck } from "./issueFunds";
import { CHECKOUT_OFF, type Refusal, refusal } from "./refusal";
import { movesCard } from "./sale";
import type { AppSession, CheckoutStore, PublicSession, StoredLook, StoredSession } from "./store";

/** What the checkout needs from the purchase record: the payment and the Card are judged there, never by the window. */
export type CheckoutPurchase = {
  wallet: string;
  packType: string | null;
  /** The pack's price in USDC base units (6 decimals). */
  price: bigint | null;
  payment: "unsigned" | "accepted" | "paid" | "failed" | "expired";
  /** When the Purchase source can identify the standard before asking for a buyback. */
  cardStandard?: "core" | "pnft" | "compressed" | "legacy";
  /** The Card has reached its owner. A candidate alone never counts toward discovery. */
  delivered?: boolean;
  /** When the pack was reserved. */
  createdAt?: number;
  /** The reservation's hold; a pack never paid for whose hold is gone can be replaced. */
  hold?: Hold;
  holdUntil?: number;
  signature: string | null;
  card: { address: string; name: string; imageUrl: string | null } | null;
  /** What the vault said of the pull. */
  pulled?: Omit<CardPull, "wallet" | "pack">;
  /** Paid and not opened for a reason the buyer is told (`packStuck`). */
  stuck?: PackStuck;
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
  /** The Pack's Card, which its sale must move: the operator board checks it on chain. */
  card: string | null;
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
   * The Packs on sale, checked again before every reservation. Without it no public session opens.
   */
  packsOnSale?: () => Promise<string[]>;
  pagesUnavailable?: boolean;
  customized?: (mint: string) => boolean;
  published?: (id: string) => { mint: string; revision: number; packs: string[] } | undefined;
  /** The wallet owed the page's share on a pack reserved from it now: its owner while they still control the token. */
  owedOwner?: (id: string) => Promise<string | undefined>;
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
  sol?: SolCheck;
  saleOnly?: boolean;
  knownNonCore?: (card: string) => boolean;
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
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** The most USDC a deposit-token price is asked for: a $1,000 pack's best Card sells for well under it. */
const MAX_QUOTE_USDC = 100_000_000_000n;
/** A session whose pack was not paid for reads abandoned after this long without a change. */
export const ABANDON_AFTER_MS = 30 * 60_000;
/** How long a returning Player is offered a pack an earlier session paid for. */
const WAITING_FOR_MS = 30 * 86_400_000;
/** How far a sale's block time may sit before the session opened, for the chain's clock against ours. */
const CLOCK_SLACK_SECS = 120;

export const NOT_FOUND = refusal(404, "NOT_FOUND", "No such checkout session.");
export const WRONG_KEY = refusal(401, "WRONG_KEY", "This key is not the app's server key.");
const ENDED = refusal(409, "SESSION_ENDED", "This checkout has ended.");
const NOT_SOLD = refusal(409, "NOT_SOLD", "This checkout's Card has not been sold.");
const NO_DEPOSIT_TOKEN = refusal(409, "NO_DEPOSIT_TOKEN", "This app takes its deposits in USDC.");
const BAD_WALLET = refusal(400, "BAD_WALLET", "wallet must be a Solana address.");
const SWAPPED = refusal(409, "SWAPPED", "This checkout's sale was swapped already.");
const SALE_UNVERIFIED = refusal(
  409,
  "SWAP_UNVERIFIED",
  "A sale of this Card landed and is being checked by Kasor.",
);
const SWAP_UNVERIFIED = refusal(
  409,
  "SWAP_UNVERIFIED",
  "A swap of this sale landed and is being checked by Kasor.",
);

// A signed attempt before the sale ends is for the Card. Afterward it can only be a separate swap.
function settlementBlock(s: StoredSession) {
  if (s.unverifiedSwap) return s.ended === "sold" ? SWAP_UNVERIFIED : SALE_UNVERIFIED;
  if (s.pendingSale) return SALE_ON_ITS_WAY;
  if (s.pendingSwap) return s.ended === "sold" ? SWAP_PENDING : SALE_ON_ITS_WAY;
}

/** A checkout's purchase record did not answer: whether it was paid is not known, which is never "unpaid". */
export const PURCHASE_UNREAD = refusal(
  503,
  "PURCHASE_UNREAD",
  "Kasor can't read this payment right now. Nothing new is needed from you: try again in a moment.",
);
export class CheckoutUnread extends Error {
  constructor() {
    super(PURCHASE_UNREAD.error);
  }
}

export const WRONG_SECRET = refusal(
  401,
  "WRONG_SECRET",
  "This is not the secret this checkout was opened with.",
);
/** How many of a wallet's checkouts the recovery list returns. */
const RECOVERY_LIST = 20;
/** Holds that end a reservation nobody paid for: its session may take another pack. */
const GONE_HOLDS: readonly (Hold | undefined)[] = ["cancelled", "lapsed", "superseded", "void"];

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
    return data ? [{ field, hash: sha256(data), data }] : [];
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

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
/** A failed or lapsed purchase may be replaced. */
const replaceable = (p: CheckoutPurchase | undefined) =>
  p === undefined ||
  p.payment === "failed" ||
  p.payment === "expired" ||
  (p.payment === "unsigned" && GONE_HOLDS.includes(p.hold));

/** A transaction for it exists that the wallet signed, or still may: only the chain says it did not land. */
const mayLand = (p: CheckoutPurchase | undefined) =>
  p?.payment === "accepted" || (p?.payment === "unsigned" && p.hold === "live");

/** Paid by the purchase record's word: its payment proven, or its Card delivered (which only a paid pack gets). */
const paidFor = (
  p: CheckoutPurchase | undefined,
): p is CheckoutPurchase & { payment: "paid" | "accepted" | "unsigned" } =>
  p !== undefined &&
  p.payment !== "failed" &&
  p.payment !== "expired" &&
  (p.payment === "paid" || p.card !== null);

const earnsShare = (p: CheckoutPurchase | undefined): p is CheckoutPurchase & { price: bigint } =>
  p?.payment === "paid" && p.delivered === true && p.price !== null;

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

// An abandoned checkout can be idle (still payable) or explicitly continued into another.
// A replay of a completed move is answered before checking the states for a new move.
const allowed = {
  recover: "any",
  reserve: ["opened", "abandoned"],
  bind: ["opened", "abandoned"],
  keep: ["revealed"],
  sell: ["revealed", "kept"],
  reportSold: ["revealed", "kept"],
  swap: ["sold"],
  keepUsdc: ["sold"],
  claim: ["sold"],
  continueInto: ["opened", "abandoned"],
  waiting: ["paid", "revealed"],
} satisfies Record<string, SessionState[] | "any">;
const permits = (move: keyof typeof allowed, state: SessionState | null) => {
  const states = allowed[move];
  return states === "any" || states.some((tag) => tag === state);
};

export type Loaded = {
  s: StoredSession;
  app?: CheckoutApp;
  state: SessionState;
  purchase?: CheckoutPurchase;
};
/** An App's session whose App is still registered: the only kind the App routes act on. */
export type AppLoaded = Loaded & { s: AppSession; app: CheckoutApp };
export const isApp = (l: Loaded | undefined): l is AppLoaded =>
  l !== undefined && l.s.kind === "app" && !!l.app;

type Done = { outcome: "done"; code?: never };
type Pending = { outcome: "pending"; code: string };
type Refused = Refusal & { outcome: "refused" };
export type Outcome = Done | Pending | Refused;

const done = <T extends object>(value: T): T & Done => ({ ...value, outcome: "done" });
const pending = <T extends { code: string }>(value: T): T & Pending => ({ ...value, outcome: "pending" });
const refused = <T extends Refusal>(reason: T): T & Refused => ({ ...reason, outcome: "refused" });

export function queryOutcome<T extends Record<string, unknown> & { status?: never }>(result: T | Refusal) {
  return result.status === undefined ? done(result) : refused(result);
}

/** Recovery is independent of the Purchase, including while payment or a sale is pending. */
export function pageCheckout({ store, now }: Pick<CheckoutDeps, "store" | "now">) {
  async function recover(proof: WalletProof, request: WalletAction, message: unknown, signature: unknown) {
    const denied = refused(refusal(403, "WALLET_REQUIRED", "The checkout wallet must sign a fresh request."));
    if (request.action !== "recover" || !(await proof.verify(request, message, signature))) return denied;
    const session = request.id ? store.get(request.id) : undefined;
    if (session?.kind !== "public" || session.wallet !== request.wallet || !permits("recover", session.ended))
      return denied;
    const secret = randomBytes(32).toString("hex");
    return store.rotateSecret(session, sha256(secret), now())
      ? done({ secret })
      : refused(refusal(409, "SESSION_CHANGED", "This checkout changed during recovery."));
  }

  return { recover, pagePurchases: store.pagePurchases };
}

export function createCheckoutSessions(deps: CheckoutDeps) {
  const { store, now } = deps;
  const transactions = issuedTransactions(deps);
  const mint = NETWORKS[deps.network].usdcMint;
  const rankings = definiteCache<{ mint: string; count: number }[]>(60_000, now);
  async function mostOpened() {
    const end = now() + 1;
    const rows = store.tokenReservations(end - 86_400_000, end);
    const purchases = await Promise.all(rows.map((row) => deps.purchaseOf(row.purchase)));
    const totals = new Map<string, number>();
    for (const [i, row] of rows.entries()) {
      const purchase = purchases[i];
      if (purchase?.payment === "paid" && purchase.delivered && purchase.card)
        totals.set(row.mint, (totals.get(row.mint) ?? 0) + 1);
    }
    return [...totals]
      .map(([mint, count]) => ({ mint, count }))
      .sort((a, b) => b.count - a.count || a.mint.localeCompare(b.mint))
      .slice(0, 6);
  }
  const appOf = (id: string) =>
    networkHides(deps.network, "checkout") ? undefined : deps.apps().find((a) => a.id === id);

  /**
   * A sale may still end this checkout: it has not ended, or it is a Player's own token checkout whose Card she kept,
   * so she can still sell it for the token (a USDC checkout's kept Card sells by its own Sell). `SELLABLE` in the store.
   */
  const sellable = (s: StoredSession) =>
    !s.unverifiedSwap && (!s.ended || (s.ended === "kept" && s.kind === "public" && s.depositToken !== null));

  /** A sale-with-swap the wallet signed is on its way: until the chain decides it, the Card can go no other way. */
  const saleSwapPending = (s: StoredSession) => (s.ended !== "sold" ? s.pendingSwap : null);

  /** Whether this Pack's Card was sold through its session: a Pack the session no longer holds was not. */
  const soldThrough = (s: StoredSession, purchaseId: string) =>
    s.purchaseId === purchaseId && s.ended === "sold" && !!s.saleSignature;

  /** Where one Pack a session was bound to stands: the session's state for the Pack it holds, its own for another. */
  function packStateOf(s: StoredSession, purchaseId: string, purchase: CheckoutPurchase): SessionState {
    if (s.purchaseId === purchaseId) return stateOf(s, purchase);
    return purchase.card ? "revealed" : "paid";
  }

  /**
   * The purchase a session is bound to. Purchases are never deleted, so a bound one with no record is a read that
   * failed: it throws, and no caller can take the checkout for unpaid.
   */
  async function boundPurchase(s: StoredSession): Promise<CheckoutPurchase | undefined> {
    if (!s.purchaseId) return undefined;
    const purchase = await deps.purchaseOf(s.purchaseId);
    if (!purchase) throw new CheckoutUnread();
    return purchase;
  }

  /** Time never lets go of a checkout whose payment may still land. */
  function stateOf(s: StoredSession, purchase: CheckoutPurchase | undefined): SessionState {
    if (s.ended) return s.ended;
    if (paidFor(purchase)) return purchase.card ? "revealed" : "paid";
    return !mayLand(purchase) && now() - s.updatedAt > ABANDON_AFTER_MS ? "abandoned" : "opened";
  }

  function lookup(id: unknown) {
    const s = typeof id === "string" && ID.test(id) ? store.get(id) : undefined;
    if (!s) return undefined;
    const app = s.kind === "app" ? appOf(s.app) : undefined;
    if (s.kind === "app" && !app) return undefined;
    return { s, app, refresh: () => reconcile(s, app) };
  }

  // A revoked App cannot read the session. Its accepted transactions still need a final answer.
  async function reconcileRevoked(id: unknown) {
    const row = typeof id === "string" && ID.test(id) ? store.get(id) : undefined;
    if (row?.kind !== "app") return NOT_FOUND;
    if (row.pendingSwap || row.pendingSale) await reconcile(row, undefined);
    return revoked;
  }

  async function refresh(id: unknown): Promise<Loaded | undefined> {
    const found = lookup(id);
    if (found) return found.refresh();
    await reconcileRevoked(id);
    return undefined;
  }

  /** Reconcile the row used for authorization. Only this step may resend a pending transaction. */
  async function reconcile(s: StoredSession, app: CheckoutApp | undefined): Promise<Loaded> {
    let purchase = await boundPurchase(s);
    if (s.pendingSale && sellable(s) && s.purchaseId && paidFor(purchase) && purchase.card) {
      const session = s;
      const before = purchase;
      const purchaseId = s.purchaseId;
      s = await transactions.settleReported(
        session,
        (signature) => judgeSale(session, before, signature),
        async () => {
          purchase = await deps.purchaseOf(purchaseId);
          return sameReveal(before, purchase);
        },
      );
    }
    if (s.pendingSwap && purchase) s = await settleSwap(s, purchase);
    if (s.rehearsalPending && !settlementBlock(s) && s.depositToken && s.saleAmount !== null) {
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
    return { s, app, purchase, state: stateOf(s, purchase) };
  }

  async function settleSwap(s: StoredSession, purchase: CheckoutPurchase): Promise<StoredSession> {
    const contextChanged = differs(s, contextOf({ s, purchase }));
    if (!s.issuedSwap?.sale) {
      return transactions.settle(s, async (signature, mint) => {
        if (contextChanged) return { reason: changed.error };
        const read = await deps.readSwap(signature, { wallet: purchase.wallet, mint });
        if (!read) return undefined;
        if (read === "invalid") return { reason: "its finalized token balances are inconsistent" };
        const reason = swapProofFails(s, read, purchase.wallet);
        return reason ? { reason } : { amount: read.received, decimals: read.decimals };
      });
    }
    return transactions.settleSale(s, async (signature, mint, issued) => {
      if (contextChanged) return { reason: changed.error };
      const sale = await deps.readSale(signature);
      if (!sale) return undefined;
      if (sale.failed) return { failed: true };
      if (issued.sale?.usdcOnly) {
        const reason = saleProofFails(issued, sale, purchase);
        if (reason) return { reason };
        if (sale.usdcChange[purchase.wallet] !== issued.inAmount)
          return { reason: "the wallet did not receive the sale's USDC" };
        return { amount: issued.inAmount, decimals: USDC_DECIMALS, slot: sale.slot ?? null };
      }
      const read = await deps.readSwap(signature, { wallet: purchase.wallet, mint });
      if (!read) return undefined;
      if (read !== "invalid" && read.failed) return { failed: true };
      if (read === "invalid") return { reason: "its finalized token balances are inconsistent" };
      const reason =
        saleProofFails(issued, sale, purchase) ??
        (read.usdcChange !== 0n
          ? "it did not swap exactly the sale's USDC"
          : read.received < issued.minOut
            ? "it paid less than the quote's least"
            : undefined);
      return reason
        ? { reason }
        : { amount: read.received, decimals: read.decimals, slot: sale.slot ?? null };
    });
  }

  /**
   * Why a finalized sale-with-swap does not prove what was issued; undefined when it does. Collector Crypt's payer
   * does not sign it and the wallet's USDC only passes through, so it is judged by the Card leaving, the buyback
   * paying the sale, the wallet spending none of its own USDC and the token arriving.
   */
  function saleProofFails(
    issued: NonNullable<StoredSession["issuedSwap"]>,
    sale: SaleRead,
    purchase: CheckoutPurchase,
  ): string | undefined {
    const card = purchase.card?.address;
    if (!sale.signers.includes(purchase.wallet)) return "it was not signed by the wallet that held the Card";
    if (!card || !movesCard(sale, card, purchase.wallet)) return "it does not move this checkout's Card";
    const paid = deps.buybackPayers.reduce((sum, payer) => sum - (sale.usdcChange[payer] ?? 0n), 0n);
    if (paid < issued.inAmount) return "the vault's buyback did not pay the sale";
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

  async function refreshApp(id: unknown): Promise<AppLoaded | undefined> {
    const found = await refresh(id);
    return isApp(found) ? found : undefined;
  }

  /** A reported sale can already have landed by the time its pending signature is stored. */
  async function refreshAfterWrite(id: string): Promise<Loaded> {
    const found = await refresh(id);
    if (!found) throw new Error(`checkout session ${id} is gone after a write`);
    return found;
  }
  async function refreshAppAfterWrite(id: string): Promise<AppLoaded> {
    const found = await refreshAfterWrite(id);
    if (!isApp(found)) throw new Error(`checkout session ${id} is not an App's`);
    return found;
  }

  function paidPart({ s, purchase, state }: Loaded) {
    const paid = paidFor(purchase);
    return {
      approval:
        s.kind === "app" || differs(s, contextOf({ s, purchase })) ? undefined : transactions.waiting(s),
      ...(state === "opened" && purchase?.packType && !replaceable(purchase)
        ? {
            confirming: {
              code: purchase.packType,
              holdUntil: purchase.payment === "unsigned" ? purchase.holdUntil : undefined,
            },
          }
        : {}),
      ...(s.pendingSwap && s.ended === "sold" ? { swapPending: s.pendingSwap.signature } : {}),
      ...(s.unverifiedSwap ? { swapUnverified: true as const } : {}),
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
      rehearsalPending: s.unverifiedSwap ? undefined : s.rehearsalPending,
      rehearsedSwap: s.unverifiedSwap ? undefined : s.rehearsedSwap,
      swap: s.swap ? { ...s.swap, amount: s.swap.amount.toString() } : undefined,
    };
  }

  /** What the window may know: no app reference, nothing an app's server alone should read. */
  function windowView(
    loaded: AppLoaded,
  ): WindowSession & Pick<PublicSessionView, "swapPending" | "swapUnverified"> {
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
      ...(state === "paid" && purchase?.stuck ? { stuck: purchase.stuck } : {}),
      ...(s.usdcKeptAt !== null ? { usdcKept: true as const } : {}),
    };
  }

  function read(loaded: Loaded) {
    if (isApp(loaded)) return windowView(loaded);
    if (loaded.s.kind === "public") return publicView({ ...loaded, s: loaded.s });
    throw new Error("An App checkout needs its registration");
  }

  /** What the app's server reads with its key. Versioned: fields are added, never renamed. */
  function receipt({ s, state, purchase }: AppLoaded) {
    const paid = paidFor(purchase) ? purchase : undefined;
    const sale = saleOf(s);
    const { swap, rehearsedSwap, rehearsalPending, swapUnverified } = paidPart({ s, state, purchase });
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
      ...(swapUnverified ? { swapUnverified } : {}),
      rehearsalPending,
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

  // A finalized sale can only be proven where a buyback payer is known.
  const available = () => deps.buybackPayers.length > 0;

  async function openApp(app: CheckoutApp, body: Record<string, unknown>) {
    if (!available()) return refused(CHECKOUT_OFF);
    if (typeof body.returnUrl !== "string" || !returnAllowed(app, body.returnUrl))
      return refused(
        refusal(400, "RETURN_NOT_ALLOWED", "This return address is not one the app registered."),
      );
    const reference = body.reference ?? null;
    if (reference !== null && (typeof reference !== "string" || reference.length > 128))
      return refused(refusal(400, "BAD_REFERENCE", "reference must be text of at most 128 characters."));
    const looked = lookOf(app, body.look);
    if ("error" in looked) return refused(refusal(400, "BAD_LOOK", looked.error));
    const s = store.open(
      {
        id: deps.newId(),
        app: app.id,
        reference,
        returnUrl: body.returnUrl,
        packs: app.packs,
        depositToken: app.depositToken ?? null,
        look: looked.look,
      },
      now(),
      looked.images,
    );
    return done({ session: windowView(await refreshAppAfterWrite(s.id)) });
  }

  /** Ana's own checkout for a token: her wallet, the token and the Packs offered for it now are fixed at opening. */
  async function openPublic(body: Record<string, unknown>) {
    if (
      Object.keys(body).some((key) => !["wallet", "source", "page", "revision", "destination"].includes(key))
    )
      return refused(refusal(400, "BAD_REQUEST", "This checkout only opens a Pack."));
    if (!available() || deps.pagesUnavailable || !deps.packsOnSale) return refused(CHECKOUT_OFF);
    const { wallet } = body;
    const page = typeof body.page === "string" ? deps.published?.(body.page) : undefined;
    if ("page" in body && (!page || body.revision !== page.revision || "destination" in body))
      return refused(pageChanged);
    const destination = page?.mint ?? body.destination;
    if (destination !== null && (typeof destination !== "string" || !WALLET.test(destination)))
      return refused(
        refusal(400, "BAD_DESTINATION", "destination must be a token's mint, or null for USDC."),
      );
    if (typeof wallet !== "string" || !WALLET.test(wallet)) return refused(BAD_WALLET);
    if (destination === WSOL_MINT)
      return refused(
        refusal(400, "SOL_NOT_OFFERED", "SOL is not offered as a destination yet: pick USDC or a token."),
      );
    const source = body.source ?? "direct";
    // A page or its button opens a session through the page, which names its own token and Packs.
    if (page ? source !== "button" && source !== "page" : source !== "direct")
      return refused(refusal(400, "BAD_SOURCE", "Only a direct checkout opens here."));
    const token = destination === mint || destination === NETWORKS.mainnet.usdcMint ? null : destination;
    // A Rip pays USDC for a Pack: nothing is read about the token, which matters only when a Card is sold into it.
    let packs = await deps.packsOnSale();
    if (page)
      packs = pagePacks(
        packs.map((code) => ({ code })),
        page,
      ).map((pack) => pack.code);
    if (
      page
        ? deps.published?.(String(body.page))?.revision !== page.revision
        : deps.customized?.(token ?? NETWORKS.mainnet.usdcMint)
    )
      return refused(pageChanged);
    if (packs.length === 0) return refused(refusal(409, "NO_PACKS", "No Packs are on sale right now."));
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
    const loaded = await refreshAfterWrite(s.id);
    return done({ session: read(loaded), secret });
  }

  /**
   * The checkout a Card was bought through, for anyone viewing it, from its newest Purchase: a Card sold back and pulled
   * again elsewhere has the newer Purchase's. Null from Kasor's own Packs; `token` null from a USDC checkout.
   */
  async function cardOrigin(card: string) {
    if (!WALLET.test(card)) return refusal(400, "BAD_CARD", "That is not a Card's address.");
    const purchase = await deps.purchaseWithCard(card);
    const s = purchase ? store.publicOfPurchase(purchase) : undefined;
    const origin: CardOrigin | null = s
      ? { card, session: s.id, token: s.depositToken, page: s.page?.id ?? null, ...(await pullOf(purchase)) }
      : null;
    return { origin };
  }

  async function pullOf(id: string | undefined): Promise<Pick<CardOrigin, "pull">> {
    // Only the Card's looks hang on it: a record that cannot be read must not hide its token.
    const read = id ? await deps.purchaseOf(id).catch(() => undefined) : undefined;
    return read?.packType ? { pull: { wallet: read.wallet, pack: read.packType, ...read.pulled } } : {};
  }

  /** A wallet's own checkouts that hold a paid Pack and wait for a step: the way back on another device. */
  async function ofWallet(wallet: string) {
    if (!WALLET.test(wallet)) return BAD_WALLET;
    const sessions: PublicSessionView[] = [];
    for (const s of store.publicOf(wallet)) {
      if (sessions.length === RECOVERY_LIST) break;
      // One record that cannot be read is left out: what stops a second payment is the purchase record itself.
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
        (s.rehearsalPending || (deps.swaps && !deps.swaps.saleOnly));
      const paying = purchase.payment === "accepted";
      if (state !== "paid" && state !== "revealed" && !paying && !waitsForSwap) continue;
      sessions.push(publicView({ s, purchase, state }));
    }
    return { sessions };
  }

  /** The token page each of a wallet's Cards was bought on: the Card's screen remembers it on any device. */
  async function cardsOf(wallet: string) {
    if (!WALLET.test(wallet)) return BAD_WALLET;
    const sessions = store.purchasedOf(wallet);
    const purchases = await Promise.all(
      sessions.map((s) => (s.purchaseId ? deps.purchaseOf(s.purchaseId) : undefined)),
    );
    const cards = new Map<string, CardOrigin>();
    for (const [i, s] of sessions.entries()) {
      const purchase = purchases[i];
      const card = purchase?.card?.address;
      if (purchase?.wallet !== wallet || !paidFor(purchase) || !card || cards.has(card)) continue;
      // A Card still on its way has no delivered pull to compare with yet.
      if (purchase.delivered && (await pulledAgain(s, card))) continue;
      cards.set(card, { card, session: s.id, token: s.depositToken, page: s.page?.id ?? null });
    }
    return { cards: [...cards.values()] };
  }

  /** A retry uses the initial authorization only while the credential is unchanged. */
  function attempts(first: Loaded) {
    let initial = true;
    return async () => {
      if (initial) {
        initial = false;
        return first;
      }
      const current = await refresh(first.s.id);
      if (!current) return NOT_FOUND;
      if (
        first.s.kind === "public" &&
        (current.s.kind !== "public" || first.s.secretHash !== current.s.secretHash)
      )
        return WRONG_SECRET;
      return current;
    };
  }

  function publicAttempts(first: Loaded) {
    const next = attempts(first);
    return async () => {
      const found = await next();
      if ("code" in found) return found;
      if (found.s.kind !== "public") return NOT_FOUND;
      return { ...found, s: found.s };
    };
  }

  type PlayerLoaded = Loaded & {
    s: StoredSession & { wallet: string };
    context: ReturnType<typeof contextOf>;
    check: () => Promise<Refusal | undefined>;
  };
  function playerAttempts(first: Loaded): () => Promise<PlayerLoaded | Refusal> {
    const next = attempts(first);
    return async () => {
      const found = await next();
      if ("code" in found) return found;
      const { s, purchase } = found;
      if (s.kind === "app") {
        if (!appOf(s.app)) return revoked;
        if (s.ended === "abandoned") return ENDED;
      }
      const context = contextOf(found);
      if (!settlementBlock(s) && differs(s, context)) {
        store.discardIssue(s);
        return changed;
      }
      if (s.kind === "app" && (!s.purchaseId || !paidFor(purchase)))
        return refusal(409, "NOT_PAID", "This checkout has no paid pack.");
      const check = async () => {
        const current = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
        if (s.kind === "app" && !appOf(s.app)) return revoked;
        if (
          !paidFor(current) ||
          current.wallet !== context.wallet ||
          (current.card?.address ?? null) !== context.card
        )
          return changed;
      };
      return { ...found, s: { ...s, wallet: context.wallet }, context, check };
    };
  }
  function swappable(first: Loaded) {
    const next = playerAttempts(first);
    return async (): Promise<(Loaded & Swappable) | Refusal> => {
      const found = await next();
      if ("code" in found) return found;
      const s = found.s;
      if (!permits("swap", found.state) || s.saleAmount === null) return NOT_SOLD;
      if (!s.depositToken) return NO_DEPOSIT_TOKEN;
      const { swaps, chain } = deps;
      if (!swaps || swaps.saleOnly || !chain)
        return refusal(409, "SWAPS_OFF", "Swaps do not run on this network: the USDC stays in the wallet.");
      if (s.swap) return SWAPPED;
      if (s.unverifiedSwap) return SWAP_UNVERIFIED;
      const { saleAmount, depositToken } = s;
      return { ...found, s: { ...s, saleAmount, depositToken }, swaps, chain };
    };
  }

  async function swapQuote(first: Loaded, approvalId?: string, idAware = true) {
    const result = await transactions.issue(swappable(first), approvalId, idAware);
    if ("code" in result) return refused(result);
    return done({ ...result, session: read(await refreshAfterWrite(first.s.id)) });
  }

  async function sendSwap(first: Loaded, signed: string, approvalId?: string) {
    const result = await transactions.accept(swappable(first), signed, approvalId);
    if ("code" in result) return refused(result);
    return pending({ code: "SWAP_SENT", session: read(result) });
  }

  function saleRefusal(move: "sell" | "reportSold", { s, state }: Loaded) {
    if (s.unverifiedSwap && s.ended !== "sold") return SALE_UNVERIFIED;
    if (!sellable(s)) return ENDED;
    if (move === "reportSold" && saleSwapPending(s)) return SALE_ON_ITS_WAY;
    return permits(move, state) ? undefined : NOT_REVEALED;
  }

  // A kept Card sold back and pulled again belongs to its newest Purchase.
  async function pulledAgain(s: StoredSession, card: string) {
    const newest = await deps.purchaseWithCard(card);
    return newest !== undefined && newest !== s.purchaseId;
  }

  /** Only an App may request the issued sale on its own. A public checkout uses the combined transaction. */
  async function saleWithSwap(found: PlayerLoaded, usdc = false): Promise<SaleWithSwap | Refusal> {
    const { s, state, purchase } = found;
    const refused = saleRefusal("sell", found);
    if (refused) return refused;
    if (!purchase?.card) return NOT_REVEALED;
    if (s.kind === "public" && !s.depositToken) return NO_DEPOSIT_TOKEN;
    const { swaps, chain } = deps;
    if (!swaps?.issueSale || !chain || (s.kind === "public" && swaps.saleOnly)) return SALE_SWAP_UNFIT;
    const usdcOnly = s.kind === "app" && (usdc || !s.depositToken || swaps.saleOnly);
    if (state === "kept" && (await pulledAgain(s, purchase.card.address))) return ENDED;
    return {
      s,
      context: found.context,
      check: found.check,
      usdcMint: usdcOnly ? mint : undefined,
      card: purchase.card.address,
      issueSale: swaps.issueSale,
      swaps,
      chain,
    };
  }

  /** Asking reserves a message for approval. Only its signed copy can start a sale. */
  async function sellQuote(first: Loaded, usdc = false, approvalId?: string, idAware = true) {
    const next = playerAttempts(first);
    const result = await transactions.issueSale(
      async () => {
        const found = await next();
        if ("code" in found) return found;
        const prepared = await saleWithSwap(found, usdc);
        if ("code" in prepared) return prepared;
        const standard = found.purchase?.cardStandard;
        if (standard ? standard !== "core" : prepared.swaps.knownNonCore?.(prepared.card))
          return SALE_SWAP_UNFIT;
        return prepared;
      },
      approvalId,
      idAware,
    );
    if ("code" in result) return refused(result);
    return done({ ...result, session: read(await refreshAfterWrite(first.s.id)) });
  }

  async function sendSale(first: Loaded, signed: string, approvalId?: string) {
    const result = await transactions.acceptSale(playerAttempts(first), saleWithSwap, signed, approvalId);
    if ("code" in result) return refused(result);
    const session = read(result.session);
    return result.done ? done({ session }) : pending({ code: "SALE_SENT", session });
  }

  async function reportSold(first: Loaded, signature: string, forToken = false) {
    const id = first.s.id;
    const result = await transactions.report(attempts(first), signature, forToken, async (found) => {
      const { s, state, purchase } = found;
      const refused = saleRefusal("reportSold", found);
      if (refused) return refused;
      if (!purchase) return NOT_REVEALED;
      if (state === "kept" && purchase.card && (await pulledAgain(s, purchase.card.address))) return ENDED;
      if (s.kind === "public" && s.pendingSale && s.pendingSale.signature !== signature)
        return SALE_ON_ITS_WAY;

      return {
        prove: (sig) => judgeSale(s, purchase, sig),
        samePurchase: async () => !!s.purchaseId && sameReveal(purchase, await deps.purchaseOf(s.purchaseId)),
      };
    });
    if ("code" in result) return refused(result);
    if ("session" in result) return done({ session: read(result.session) });
    const session = read(await refreshAfterWrite(id));
    if (result.pending)
      return pending({
        code: "SALE_PENDING",
        error: "The sale is not on chain yet. It is checked again on every read.",
        session,
      });
    return done({ session });
  }

  async function keepUsdc(first: Loaded) {
    const next = publicAttempts(first);
    for (;;) {
      const found = await next();
      if ("code" in found) return refused(found);
      const { s } = found;
      if (!permits("keepUsdc", found.state) || s.saleAmount === null) return refused(NOT_SOLD);
      if (s.swap) return refused(SWAPPED);
      if (s.pendingSwap) return refused(SWAP_PENDING);

      const blocked = await transactions.approvalBlock(s);
      if (blocked) return refused(blocked);
      if (s.usdcKeptAt !== null || store.usdcKept(s, now()))
        return done({ session: read(await refreshAfterWrite(s.id)) });
    }
  }

  async function cancelApproval(first: Loaded, id?: string) {
    const next = attempts(first);
    for (;;) {
      const found = await next();
      if ("code" in found) return refused(found);
      const { s } = found;
      if (!id || s.issuedSwap?.approval?.id !== id || settlementBlock(s)) return done({});
      if (store.discardIssue(s)) return done({});
    }
  }

  async function keep(first: Loaded) {
    const next = attempts(first);
    for (;;) {
      const found = await next();
      if ("code" in found) return refused(found);
      const { s, state } = found;
      if (s.ended === "sold") return refused(ENDED);
      const settlement = settlementBlock(s);
      if (settlement) return refused(settlement);
      const blocked = !differs(s, contextOf(found)) && (await transactions.approvalBlock(s));
      if (blocked) return refused(blocked);
      if (s.ended === "kept") return done({ session: read(found) });
      if (s.ended) return refused(ENDED);
      if (!permits("keep", state)) return refused(NOT_REVEALED);

      if (store.end(s, "kept", now())) return done({ session: read(await refreshAfterWrite(s.id)) });
    }
  }
  async function refreshWaiting(found: Loaded, wallet: string) {
    if (!isApp(found)) return NOT_FOUND;
    if (!WALLET.test(wallet)) return refusal(400, "BAD_REQUEST", "wallet is required.");
    const earlier = store
      .unfinished(found.app.id, now() - WAITING_FOR_MS)
      .filter((row) => row.id !== found.s.id);
    const list = [];
    const loaded = await inGroups(earlier, 6, (e) => refreshApp(e.id));
    for (const [i, one] of loaded.entries()) {
      if (!one || one.app.id !== found.app.id || one.purchase?.wallet !== wallet) continue;
      if (!permits("waiting", one.state)) continue;
      list.push({
        id: (earlier[i] as (typeof earlier)[number]).id,
        state: one.state,
        card: one.purchase.card ?? undefined,
      });
    }
    return { waiting: list };
  }

  async function continueInto(
    id: string,
    into: unknown,
  ): Promise<Refused | (Done & { session: WindowSession })> {
    const found = await refreshApp(id);
    if (!found) return refused(NOT_FOUND);
    const target = await refreshApp(into);
    const notWaiting = refusal(409, "NOT_WAITING", "That checkout has no paid pack waiting in this app.");
    if (!target || target.app.id !== found.app.id || target.s.id === id) return refused(notWaiting);
    if (!permits("waiting", target.state)) return refused(notWaiting);
    if (found.s.continuedIn === target.s.id) return done({ session: windowView(found) });
    if (found.s.ended) return refused(ENDED);
    const settlement = settlementBlock(found.s);
    if (settlement) return refused(settlement);
    if (found.purchase?.payment === "accepted" || !permits("continueInto", found.state))
      return refused(refusal(409, "SESSION_PAID", "This checkout has its own pack."));
    if (!store.continuedIn(found.s, target.s.id, now())) return continueInto(id, into);
    return done({ session: windowView(await refreshAppAfterWrite(id)) });
  }

  /** An amount of USDC in the session's token: the App's deposit token, or the token a Player's own checkout buys. */
  async function depositToken(found: Loaded, amount: string) {
    const token = found.s.depositToken;
    if (!token) return NO_DEPOSIT_TOKEN;
    if (!/^\d{1,12}$/.test(amount) || BigInt(amount) > MAX_QUOTE_USDC)
      return refusal(400, "BAD_REQUEST", "amount must be whole USDC base units, at most 100,000 USDC.");
    const quote = deps.depositQuote();
    if (!quote) return refusal(503, "PRICES_OFF", "Token prices can't be read on this server.");
    try {
      return { quote: await quote(token, BigInt(amount)) };
    } catch {
      return refusal(503, "PRICES_OFF", "Token prices can't be read right now. Try again in a minute.");
    }
  }

  /**
   * The paid and delivered rips of one app, or of every app, newest first: each Pack its sessions were bound to, with its Pack Fee
   * and the app's share. A Pack whose payment landed after the session took another owes the rip's part: its Card was
   * not sold through the checkout.
   */
  async function record(appId?: string): Promise<RipRecord[]> {
    const entries = store.appPurchases(appId);
    const purchases = await Promise.all(entries.map((entry) => deps.purchaseOf(entry.purchaseId)));
    const rows: RipRecord[] = [];
    for (const [i, { session: s, purchaseId, packFeeBps }] of entries.entries()) {
      const purchase = purchases[i];
      if (!earnsShare(purchase)) continue;
      // A rip bound before the fee record carries no rate: it owes nothing.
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
        share: owedOf(fee, soldThrough(s, purchaseId)).toString(),
        state: packStateOf(s, purchaseId, purchase),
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
    const entries = store.ownerFees(owner);
    const purchases = await Promise.all(entries.map((entry) => deps.purchaseOf(entry.purchase)));
    const rows: OwnerRipRecord[] = [];
    for (const [i, { session: s, purchase: purchaseId, boundAt, fee }] of entries.entries()) {
      const purchase = purchases[i];
      if (!earnsShare(purchase)) continue;
      if (!fee || !s.page || s.source === "direct") continue;
      // Also a pack reserved before the rule was recorded with its owner: an owner's own pack owes nothing.
      if (fee.owner === purchase.wallet) continue;
      const sold = soldThrough(s, purchaseId);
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
        card: purchase.card?.address ?? null,
        saleSignature: sold ? s.saleSignature : null,
        packFeeBps: fee.packFeeBps,
        packFee: owed.packFee.toString(),
        share: owedOf(owed, sold).toString(),
        state: packStateOf(s, purchaseId, purchase),
      });
    }
    return rows;
  }

  async function rips(app: string) {
    const list = await record(app);
    const share = list.reduce((sum, r) => sum + BigInt(r.share), 0n);
    return { app, rips: list, share: share.toString(), decimals: USDC_DECIMALS };
  }

  async function claim(first: AppLoaded) {
    let found = first;
    for (;;) {
      if (found.s.claimedAt !== null)
        return refused({
          ...refusal(409, "ALREADY_CLAIMED", "This session was claimed before."),
          receipt: receipt(found),
        });
      if (!permits("claim", found.state))
        return refused({
          ...refusal(409, "NOT_SOLD", "Only a sold session can be claimed."),
          receipt: receipt(found),
        });
      if (found.s.pendingSwap || (found.s.rehearsalPending && !found.s.unverifiedSwap))
        return refused(SWAP_PENDING);
      if (store.claim(found.s, now()))
        return done({ receipt: receipt(await refreshAppAfterWrite(found.s.id)) });
      const current = await refreshApp(first.s.id);
      if (!current) return refused(NOT_FOUND);
      if (current.app.keyHash !== first.app.keyHash) return refused(WRONG_KEY);
      found = current;
    }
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
    const found = await refresh(id).catch((error) => {
      if (error instanceof CheckoutUnread) return "unread" as const;
      throw error;
    });
    if (found === "unread") return PURCHASE_UNREAD;
    if (!found) return NOT_FOUND;
    const { s, purchase, state } = found;
    if (s.ended) return ENDED;
    if (s.kind === "public" && wallet !== s.wallet)
      return refusal(403, "NOT_THIS_WALLET", "This checkout was opened for another wallet.");
    const settlement = settlementBlock(s);
    if (settlement) return settlement;
    const refused = await checkOffer(s, packType);
    if (refused) return refused;
    if (!stillPublished(s)) return pageChanged;
    if (purchase?.payment === "accepted")
      return refusal(409, "SESSION_PAYING", "This checkout's payment is on its way.");
    if (!permits("reserve", state))
      return refusal(409, "SESSION_PAID", "This checkout's pack is already paid for.");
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
   * new one only in place of a failed or expired payment or a lost hold.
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
    const settlement = settlementBlock(s);
    if (settlement) return settlement;
    const refused = await checkOffer(s, packType);
    if (refused) return refused;
    // Not known is not replaceable: the caller takes its new reservation back.
    const held = await boundPurchase(s).catch((error) => {
      if (error instanceof CheckoutUnread) return "unread" as const;
      throw error;
    });
    if (held === "unread") return PURCHASE_UNREAD;
    if (!replaceable(held))
      return refusal(409, "SESSION_HOLDS_A_PACK", "This checkout holds a pack that may still be paid for.");
    // The owner is the page's at this reservation, if they still control its token: a page unpublished or taken over
    // later changes nothing recorded. Read before the page is checked, so no wait falls between the check and the bind.
    const owner = s.kind === "public" && s.page ? await deps.owedOwner?.(s.page.id) : undefined;
    if (!stillPublished(s)) return pageChanged;
    // An owner buying from their own page is owed nothing: the share is for the buyers a page brings.
    const fee =
      s.kind === "app"
        ? { packFeeBps: PACK_FEE_BPS }
        : owner && owner !== purchase.wallet
          ? { packFeeBps: PACK_FEE_BPS, owner }
          : null;
    if (!s.ended && permits("bind", stateOf(s, held)) && store.bind(s, purchaseId, fee, now()))
      return undefined;
    const current = store.get(id);
    if (current && current.revision !== s.revision && current.purchaseId !== purchaseId)
      return bindPurchase(id, purchaseId, created, packType);
    return current?.purchaseId === purchaseId
      ? undefined
      : refusal(409, "NOT_THIS_CHECKOUT", "This reservation belongs to another checkout.");
  }

  return {
    available,
    recover: pageCheckout(deps).recover,
    lookup,
    reconcileRevoked,
    openApp,
    openPublic,
    refresh,
    read,
    receipt,
    claim,
    keep,
    keepUsdc,
    reportSold,
    cancelApproval,
    sellQuote,
    sendSale,
    swapQuote,
    sendSwap,
    continueInto,
    refreshWaiting,
    depositToken,
    record,
    ownerRecord,
    rips,
    beforeReserve,
    bindPurchase,
    cardOrigin,
    ofWallet,
    cardsOf,
    appOf,
    discovery: () => rankings.get(deps.network, mostOpened),
  };
}
