import { type AttemptChain, resolveAttempt, seenStatus } from "@kasor/sdk";
import { SwapRefused } from "@/lib/tokenSwap";
import { type Refusal, refusal } from "./refusal";
import type { ChainAttempts, CheckoutDeps, CheckoutSwaps } from "./routes";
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

export const SWAP_PENDING = refusal(409, "SWAP_PENDING", "A swap of this sale is on its way.");
export const NO_SWAP = refusal(503, "NO_SWAP", "No swap can be built right now.");
/**
 * How many blocks a blockhash can still land a transaction after the block it names. A sale's blockhash already exists
 * when its signature reaches Kasor, so the sale lands by the height read then plus this, or never.
 */
export const BLOCKHASH_LIFE = 151n;
/** Building the transaction counts against the minute the Player has to approve it. */
const SWAP_LIFETIME_MS = 60_000;
export const SWAP_EXPIRED = refusal(409, "SWAP_EXPIRED", "This quote has expired. Ask for a fresh one.");
/** A slot takes about 400 ms. The quote shows only whole seconds left. */
const secondsOfBlocks = (blocks: bigint) => (blocks > 0n ? Math.floor((Number(blocks) * 400) / 1000) : 0);

const expiresAt = (issuedAt: number) => issuedAt + SWAP_LIFETIME_MS;

export function quoteSeconds(issuedAt: number, now: number, blocksLeft: bigint) {
  return Math.min(Math.floor((expiresAt(issuedAt) - now) / 1000), secondsOfBlocks(blocksLeft));
}

export function expired(issued: IssuedSwap, height: bigint, now: number) {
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

async function send(swaps: CheckoutSwaps, bytes: string) {
  await swaps.send(new Uint8Array(Buffer.from(bytes, "base64"))).catch(() => undefined);
}

type Proof = (
  signature: string,
  mint: string,
) => Promise<Pick<Swap, "amount" | "decimals"> | { reason: string } | undefined>;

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

/** The plain swap spends the proceeds of an already recorded sale. */
function plainSwap(store: CheckoutStore) {
  return {
    check: swapBlocked,
    build: ({ s, swaps }: Swappable) =>
      swaps.issue({ wallet: s.wallet, mint: s.depositToken, usdc: s.saleAmount }),
    matches: (issued: IssuedSwap) => !issued.sale,
    issue: store.issueSwap,
    keep: store.swapSent,
    clear: store.swapNotLanded,
    hold: store.swapUnverified,
    record: store.swapped,
  };
}

export function issuedTransactions(deps: Pick<CheckoutDeps, "store" | "now" | "chain" | "swaps">) {
  const { store, now } = deps;
  const entry = plainSwap(store);

  function issue(load: Load<Swappable>) {
    return retry(load, async (found) => {
      const { s, chain } = found;
      if (s.pendingSwap) return SWAP_PENDING;
      const usdc = s.saleAmount;
      const blocked = await entry.check(found);
      if (blocked) return blocked;
      const issuedAt = now();
      let issued: Awaited<ReturnType<CheckoutSwaps["issue"]>>;
      try {
        issued = await entry.build(found);
      } catch (error) {
        return error instanceof SwapRefused ? refusal(503, "NO_SWAP", error.message) : NO_SWAP;
      }
      const messageHash = messageHashOf(issued.transaction);
      if (!messageHash) return NO_SWAP;
      const terms = {
        messageHash,
        validUntil: issued.validUntil,
        inAmount: usdc,
        minOut: issued.minOut,
        issuedAt,
      };
      const height = await chain.blockHeight().catch(() => undefined);
      if (height === undefined) return NO_SWAP;
      const validForSecs = quoteSeconds(issuedAt, now(), issued.validUntil - height);
      if (validForSecs <= 0) return SWAP_EXPIRED;
      if (!entry.issue(s, terms, now())) return undefined;
      return {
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
      };
    });
  }

  function accept<T extends Swappable>(load: Load<T>, signed: string) {
    return retry(load, async (found) => {
      const { s, swaps, chain } = found;
      const bytes = new Uint8Array(Buffer.from(signed, "base64"));
      const proof = await signedByWallet(bytes, s.wallet);
      if (!proof) return refusal(400, "NOT_SIGNED", "The swap is not signed by this checkout's wallet.");
      if (s.pendingSwap?.signature === proof.signature) return found;
      if (s.pendingSwap) return SWAP_PENDING;
      const issued = s.issuedSwap;
      if (!issued || !entry.matches(issued) || issued.messageHash !== proof.messageHash)
        return refusal(
          400,
          "SWAP_NOT_ISSUED",
          "This is not the swap Kasor issued for this sale. Ask for a fresh quote.",
        );
      const blocked = await entry.check(found);
      if (blocked) return blocked;
      let height: bigint;
      try {
        height = await chain.blockHeight();
      } catch {
        return refusal(503, "CHAIN_UNREACHABLE", "The chain can't be read right now. Try again in a moment.");
      }
      if (expired(issued, height, now())) return SWAP_EXPIRED;
      if (store.signatureUsed(proof.signature))
        return refusal(409, "SWAP_USED", "This transaction is another checkout's.");
      const attempt = { signature: proof.signature, validUntil: issued.validUntil, bytes: signed };
      if (!entry.keep(s, attempt, now())) return undefined;
      await send(swaps, attempt.bytes);
      // Refresh would settle and resend at once. Read only the stored row here.
      return { ...found, s: store.get(s.id) as PublicSession };
    });
  }

  async function settlePending(
    s: StoredSession,
    pending: Pending,
    clear: CheckoutStore["swapNotLanded"],
    landed: (signature: string, at: number) => Promise<boolean>,
  ): Promise<StoredSession> {
    const { chain, swaps } = deps;
    const { signature, validUntil, bytes } = pending;
    if (!chain || !validUntil) return s;
    let outcome: SwapAttempt;
    try {
      outcome = await chain.attempt(signature, validUntil);
    } catch {
      return s;
    }
    const at = now();
    if (outcome === "unknown") {
      if (bytes && swaps) await send(swaps, bytes);
      return s;
    }
    const changed = outcome === "landed" ? await landed(signature, at) : clear(s, at);
    return changed ? (store.get(s.id) ?? s) : s;
  }

  async function settle(s: StoredSession, prove: Proof): Promise<StoredSession> {
    const { pendingSwap, issuedSwap, depositToken } = s;
    if (!deps.swaps || !pendingSwap || !issuedSwap || !entry.matches(issuedSwap) || !depositToken) return s;
    return settlePending(s, pendingSwap, entry.clear, async (signature, at) => {
      const proof = await prove(signature, depositToken);
      if (!proof) return false;
      if ("reason" in proof) return entry.hold(s, { signature, reason: proof.reason }, at);
      return entry.record(s, { ...proof, signature, mint: depositToken }, at);
    });
  }

  return { issue, accept, settle };
}
