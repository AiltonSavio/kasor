import { type AttemptChain, resolveAttempt, seenStatus } from "@kasor/sdk";
import { SaleSwapUnfit } from "@/lib/saleSwap";
import { SwapRefused } from "@/lib/tokenSwap";
import { type Refusal, refusal } from "./refusal";
import type { ChainAttempts, CheckoutDeps, CheckoutSwaps } from "./session";
import { messageHashOf, signedByWallet } from "./signed";
import type { CheckoutStore, IssuedSwap, Pending, PublicSession, StoredSession, Swap } from "./store";

/** What the chain answers for one signature, its history searched; null when it has never seen it. */
type Seen = { confirmationStatus: string | null; err: unknown } | null;

export type SwapAttemptChain = {
  status(signature: string): Promise<Seen>;
  /** The chain's finalized block height. */
  finalizedHeight(): Promise<bigint>;
};

export type SwapAttempt = "landed" | "refused" | "expired" | "unknown";

/**
 * Where a swap the server sent stands: the SDK's attempt rule, read at finalized only. A swap spends the sale's USDC,
 * so a confirmed answer, which a dropped fork can still undo, must not let another swap start.
 */
export async function settleAttempt(
  signature: string,
  validUntil: bigint,
  chain: SwapAttemptChain,
): Promise<SwapAttempt> {
  const finalized: AttemptChain = {
    status: async (sig) => {
      const seen = await chain.status(sig);
      if (!seen) return undefined;
      return seen.confirmationStatus === "finalized" ? seenStatus(seen) : { status: "unconfirmed" };
    },
    blockHeight: () => chain.finalizedHeight(),
  };
  const outcome = await resolveAttempt({ signature, lastValidBlockHeight: validUntil }, finalized);
  if (outcome.outcome === "not-landed") return outcome.why;
  return outcome.outcome;
}

export const SALE_ON_ITS_WAY = refusal(409, "SALE_PENDING", "A sale of this Card is on its way.");
export const SALE_SWAP_UNFIT = refusal(
  409,
  "SALE_SWAP_UNFIT",
  "This sale and its swap do not fit one transaction: it takes two approvals.",
);
export const NOT_REVEALED = refusal(409, "NOT_REVEALED", "This checkout's Card has not been revealed yet.");
export const SWAP_PENDING = refusal(409, "SWAP_PENDING", "A swap of this sale is on its way.");
const NO_SWAP = refusal(503, "NO_SWAP", "No swap can be built right now.");
/**
 * How many blocks a blockhash can still land a transaction after the block it names. A sale's blockhash already exists
 * when its signature reaches Kasor, so the sale lands by the height read then plus this, or never.
 */
const BLOCKHASH_LIFE = 151n;
/** Building the transaction counts against the minute the Player has to approve it. */
const SWAP_LIFETIME_MS = 60_000;
const SWAP_EXPIRED = refusal(409, "SWAP_EXPIRED", "This quote has expired. Ask for a fresh one.");
/** A slot takes about 400 ms. The quote shows only whole seconds left. */
const secondsOfBlocks = (blocks: bigint) => (blocks > 0n ? Math.floor((Number(blocks) * 400) / 1000) : 0);

const expiresAt = (issuedAt: number) => issuedAt + SWAP_LIFETIME_MS;

function quoteSeconds(issuedAt: number, now: number, blocksLeft: bigint) {
  return Math.min(Math.floor((expiresAt(issuedAt) - now) / 1000), secondsOfBlocks(blocksLeft));
}

function expired(issued: IssuedSwap, height: bigint, now: number) {
  return height > issued.validUntil || now >= expiresAt(issued.issuedAt);
}

export type Swappable = {
  s: PublicSession & { saleAmount: bigint; depositToken: string };
  swaps: CheckoutSwaps;
  chain: ChainAttempts;
};

type Load<T> = () => Promise<T | Refusal>;

/** A lost write must repeat the session guards too, including the secret after wallet recovery. */
async function retry<T extends { s: StoredSession }, R>(
  load: Load<T>,
  move: (entry: T) => Promise<R | undefined>,
): Promise<R | Refusal> {
  for (;;) {
    const entry = await load();
    if ("code" in entry) return entry;
    const result = await move(entry);
    if (result !== undefined) return result;
  }
}

async function send(swaps: CheckoutSwaps, bytes: Uint8Array) {
  await swaps.send(bytes).catch(() => undefined);
}

type SwapProof = (
  signature: string,
  mint: string,
) => Promise<(Pick<Swap, "amount" | "decimals"> & { slot?: never }) | { reason: string } | undefined>;

/** Check before issuing and again after approval. An already sent attempt must be reconciled first. */
async function swapBlocked({ s, swaps }: Swappable): Promise<Refusal | undefined> {
  const usdc = s.saleAmount;
  const funds = await swaps.balance(s.wallet).catch(() => undefined);
  if (funds === undefined)
    return refusal(503, "BALANCE_UNAVAILABLE", "Could not check the USDC in your wallet. Try again.");
  if (funds < usdc)
    return refusal(
      409,
      "SALE_FUNDS_SHORT",
      "Your wallet no longer holds the full sale amount. No swap was made.",
    );
  return undefined;
}

export type SaleWithSwap = {
  s: PublicSession & { depositToken: string };
  card: string;
  issueSale: NonNullable<CheckoutSwaps["issueSale"]>;
  swaps: CheckoutSwaps;
  chain: ChainAttempts;
};

type SaleProof = (
  signature: string,
  mint: string,
  issued: IssuedSwap,
) => Promise<
  | { failed: true }
  | { reason: string }
  | { amount: bigint; decimals: number; slot: bigint | null }
  | undefined
>;
type ReportProof = (
  signature: string,
) => Promise<Refusal | { pending: true } | { amount: bigint; slot: bigint | null }>;
async function signedCopy(signed: string, wallet: string) {
  const bytes = new Uint8Array(Buffer.from(signed, "base64"));
  const proof = await signedByWallet(bytes, wallet);
  return proof && { ...proof, bytes };
}

type Entry = Swappable | SaleWithSwap;

const saleUsed = refusal(409, "SALE_USED", "This transaction already ended another checkout.");
const swapUsed = refusal(409, "SWAP_USED", "This transaction is another checkout's.");
const combinedUsed = refusal(409, "SALE_USED", "This transaction is another checkout's.");

/** Only a separate swap spends USDC already in the wallet. A combined sale brings its own Quote and proceeds. */
function entryFor(found: Entry, store: CheckoutStore) {
  const { s } = found;
  const { wallet, depositToken: mint } = s;
  if ("issueSale" in found) {
    return {
      combined: true,
      pending: s.pendingSale || s.pendingSwap ? SALE_ON_ITS_WAY : undefined,
      build: async () => {
        const issued = await found.issueSale({ wallet, card: found.card, mint });
        return { issued, inAmount: issued.sale, sale: { quoteExpiresAt: issued.quoteExpiresAt } };
      },
      notIssued: refusal(
        400,
        "SALE_NOT_ISSUED",
        "This is not the sale Kasor built for this Card. Ask for a fresh quote.",
      ),
      used: combinedUsed,
      keep: store.saleSwapSent,
    };
  }
  const usdc = found.s.saleAmount;
  return {
    combined: false,
    pending: s.pendingSwap ? SWAP_PENDING : undefined,
    balance: () => swapBlocked(found),
    build: async () => ({
      issued: await found.swaps.issue({ wallet, mint, usdc }),
      inAmount: usdc,
      sale: undefined,
    }),
    notIssued: refusal(
      400,
      "SWAP_NOT_ISSUED",
      "This is not the swap Kasor issued for this sale. Ask for a fresh quote.",
    ),
    used: swapUsed,
    keep: store.swapSent,
  };
}

export function issuedTransactions(deps: Pick<CheckoutDeps, "store" | "now" | "chain" | "swaps">) {
  const { store, now } = deps;
  const used = (signature: string, error: Refusal) => (store.signatureUsed(signature) ? error : undefined);
  const swapSignatureUsed = (signature: string) => used(signature, swapUsed);

  function issueEntry(load: Load<Entry>) {
    return retry(load, async (found) => {
      const { s, chain } = found;
      const entry = entryFor(found, store);
      if (entry.pending) return entry.pending;
      if (entry.balance) {
        const blocked = await entry.balance();
        if (blocked) return blocked;
      }
      const issuedAt = now();
      let built: Awaited<ReturnType<typeof entry.build>>;
      try {
        built = await entry.build();
      } catch (error) {
        if (entry.combined && error instanceof SaleSwapUnfit) return SALE_SWAP_UNFIT;
        return error instanceof SwapRefused ? refusal(503, "NO_SWAP", error.message) : NO_SWAP;
      }
      const { issued, inAmount, sale } = built;
      const messageHash = messageHashOf(issued.transaction);
      if (!messageHash && !entry.combined) return NO_SWAP;
      const height = await chain.blockHeight().catch(() => undefined);
      if (!messageHash || height === undefined) return NO_SWAP;
      let validForSecs = quoteSeconds(issuedAt, now(), issued.validUntil - height);
      if (sale) validForSecs = Math.min(validForSecs, Math.floor(sale.quoteExpiresAt - now() / 1000));
      if (sale ? !(validForSecs > 0) : validForSecs <= 0) return SWAP_EXPIRED;
      const terms = { messageHash, validUntil: issued.validUntil, inAmount, minOut: issued.minOut, issuedAt };
      const stored = sale
        ? store.issueSaleSwap(s, { ...terms, sale }, now())
        : store.issueSwap(s, terms, now());
      if (!stored) return undefined;
      return {
        transaction: Buffer.from(issued.transaction).toString("base64"),
        quote: {
          inAmount: inAmount.toString(),
          outAmount: issued.outAmount.toString(),
          minOut: issued.minOut.toString(),
          validUntil: issued.validUntil.toString(),
          impact: issued.impact,
          feeLamports: issued.feeLamports,
          validForSecs,
        },
      };
    });
  }

  async function keep<T extends Entry>(
    found: T,
    signed: string,
    proof: Awaited<ReturnType<typeof signedCopy>>,
  ) {
    const { s, swaps, chain } = found;
    const entry = entryFor(found, store);
    if (!proof)
      return refusal(
        400,
        "NOT_SIGNED",
        `The ${entry.combined ? "sale" : "swap"} is not signed by this checkout's wallet.`,
      );
    if (entry.pending) return entry.pending;
    const issued = s.issuedSwap;
    if (!issued || !!issued.sale !== entry.combined || issued.messageHash !== proof.messageHash)
      return entry.notIssued;
    if (entry.balance) {
      const blocked = await entry.balance();
      if (blocked) return blocked;
    }
    let height: bigint;
    try {
      height = await chain.blockHeight();
    } catch {
      return refusal(503, "CHAIN_UNREACHABLE", "The chain can't be read right now. Try again in a moment.");
    }
    if (expired(issued, height, now()) || (issued.sale && !(now() / 1000 < issued.sale.quoteExpiresAt)))
      return SWAP_EXPIRED;
    const conflict = used(proof.signature, entry.used);
    if (conflict) return conflict;
    const attempt = { signature: proof.signature, validUntil: issued.validUntil, bytes: signed };
    if (!entry.keep(s, attempt, now())) return undefined;
    await send(swaps, proof.bytes);
    // Refresh would settle and resend at once. Read only the stored row here.
    return { ...found, s: store.get(s.id) as PublicSession };
  }

  function accept<T extends Swappable>(load: Load<T>, signed: string) {
    return retry(load, async (found) => {
      const proof = await signedCopy(signed, found.s.wallet);
      if (proof && found.s.pendingSwap?.signature === proof.signature) return found;
      return keep(found, signed, proof);
    });
  }

  function acceptSale<T extends { s: PublicSession }>(
    load: Load<T>,
    prepare: (loaded: T) => Promise<SaleWithSwap | Refusal>,
    signed: string,
  ) {
    return retry(load, async (loaded) => {
      const { s } = loaded;
      const proof = await signedCopy(signed, s.wallet);
      // A repeat can arrive after finalization, when the Card has already sold.
      if (proof && s.pendingSwap?.signature === proof.signature) return { done: false, session: loaded };
      if (proof && s.ended === "sold" && s.saleSignature === proof.signature)
        return { done: true, session: loaded };
      const found = await prepare(loaded);
      if ("code" in found) return found;
      const kept = await keep(found, signed, proof);
      if (!kept || "code" in kept) return kept;
      return { done: false, session: { ...loaded, s: kept.s } };
    });
  }

  function attempt(chain: ChainAttempts, signature: string, until: bigint) {
    return chain.attempt(signature, until).catch(() => undefined);
  }

  async function settleIssued(
    s: StoredSession,
    kind: { swap: SwapProof } | { sale: SaleProof },
  ): Promise<StoredSession> {
    const { chain, swaps } = deps;
    const { pendingSwap: pending, issuedSwap: issued, depositToken: mint } = s;
    const combined = "sale" in kind;
    if (!chain || !swaps || !pending?.validUntil || !issued || !mint || !!issued.sale !== combined) return s;
    const { signature, validUntil, bytes } = pending;
    let outcome: SwapAttempt | undefined;
    try {
      outcome = await attempt(chain, signature, validUntil);
    } catch {
      return s;
    }
    if (!outcome) return s;
    const at = now();
    const reread = (changed: boolean) => (changed ? (store.get(s.id) ?? s) : s);
    if (outcome === "unknown") {
      if (bytes) {
        const stored = Buffer.from(bytes, "base64");
        await send(swaps, combined ? stored : new Uint8Array(stored));
      }
      return s;
    }
    if (outcome !== "landed") return reread(store.swapNotLanded(s, at));
    const proof = combined ? await kind.sale(signature, mint, issued) : await kind.swap(signature, mint);
    if (!proof) return s;
    if ("failed" in proof) return reread(store.swapNotLanded(s, at));
    if ("reason" in proof) return reread(store.swapUnverified(s, { signature, reason: proof.reason }, at));
    const swap = { signature, mint, amount: proof.amount, decimals: proof.decimals };
    return reread(
      proof.slot !== undefined
        ? store.soldAndSwapped(s, { amount: issued.inAmount, slot: proof.slot }, swap, at)
        : store.swapped(s, swap, at),
    );
  }

  async function reportedAttempt(signature: string): Promise<Pending> {
    const height = await deps.chain?.blockHeight().catch(() => undefined);
    return { signature, validUntil: height === undefined ? null : height + BLOCKHASH_LIFE, bytes: null };
  }

  async function settleReported(s: StoredSession, prove: ReportProof, samePurchase: () => Promise<boolean>) {
    if (!s.pendingSale) return s;
    const { signature, validUntil, forToken } = s.pendingSale;
    const proof = await prove(signature);
    if ("amount" in proof) {
      if (await samePurchase())
        store.end(s, "sold", now(), { signature, ...proof, forToken: s.kind === "app" || !!forToken });
    } else if ("code" in proof) {
      store.saleNotLanded(s, now());
    } else if (deps.chain) {
      if (validUntil === null) {
        // A later height still gives a conservative upper bound if the first read failed.
        const pending = await reportedAttempt(signature);
        if (pending.validUntil !== null) store.saleReported(s, pending, now());
      } else {
        const outcome = await attempt(deps.chain, signature, validUntil);
        if (outcome === "expired" || outcome === "refused") store.saleNotLanded(s, now());
      }
    }
    // Another reader may have settled this signature while the chain was answering.
    return store.get(s.id) as StoredSession;
  }

  function report<T extends { s: StoredSession }>(
    load: Load<T>,
    signature: string,
    forToken: boolean,
    prepare: (loaded: T) => Promise<Refusal | { prove: ReportProof; samePurchase: () => Promise<boolean> }>,
  ) {
    return retry<T, Refusal | { session: T } | { pending: boolean }>(load, async (loaded) => {
      const { s } = loaded;
      if (s.ended === "sold" && s.saleSignature === signature) return { session: loaded };
      const entry = await prepare(loaded);
      if ("code" in entry) return entry;
      const conflict = used(signature, saleUsed);
      if (conflict) {
        // A concurrent report on this checkout is a repeat. Retry against its finished row.
        if (store.get(s.id)?.saleSignature === signature) return undefined;
        return conflict;
      }
      const proof = await entry.prove(signature);
      if ("code" in proof) return proof;
      const repeat = s.pendingSale?.signature === signature;
      const pending = "pending" in proof && !repeat ? await reportedAttempt(signature) : undefined;
      const token = s.kind === "app" || (repeat ? !!s.pendingSale?.forToken : forToken);
      if (!(await entry.samePurchase())) return NOT_REVEALED;
      if ("pending" in proof) {
        if (pending && !store.saleReported(s, pending, now(), token)) return undefined;
        return { pending: true };
      }
      if (!store.end(s, "sold", now(), { signature, ...proof, forToken: token })) return undefined;
      return { pending: false };
    });
  }

  return {
    issue: (load: Load<Swappable>) => issueEntry(load),
    issueSale: (load: Load<SaleWithSwap>) => issueEntry(load),
    accept,
    acceptSale,
    report,
    settleReported,
    swapSignatureUsed,
    settle: (s: StoredSession, swap: SwapProof) => settleIssued(s, { swap }),
    settleSale: (s: StoredSession, sale: SaleProof) => settleIssued(s, { sale }),
  };
}
