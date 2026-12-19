import { randomBytes } from "node:crypto";
import { type AttemptChain, resolveAttempt, seenStatus } from "@kasor/sdk";
import { type ApprovalWait, approvalWords, STALE_APPROVAL } from "@/lib/checkout/session";
import { NETWORKS } from "@/lib/config";
import { SaleSwapUnfit } from "@/lib/saleSwap";
import { SwapRefused } from "@/lib/tokenSwap";
import { issueBudget } from "./issueBudget";
import { differs } from "./issueContext";
import { SolCheckFailed, shortSol, solUnavailable } from "./issueFunds";
import { logMessageMismatch } from "./messageMismatch";
import { type Refusal, refusal } from "./refusal";
import type { ChainAttempts, CheckoutDeps, CheckoutSwaps } from "./session";
import { messageHashOf, signedByWallet } from "./signed";
import type { CheckoutStore, IssueContext, IssuedSwap, Pending, StoredSession, Swap } from "./store";
import { walletAdditions } from "./walletAdditions";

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
/** Minimum whole seconds left when handing an existing, unclaimed offer to a new press. */
const REUSE_MIN_SECONDS = 20;
/** A new build must still have at least one whole second of validity when it finishes. */
const FRESH_MIN_SECONDS = 1;
const stale = refusal(409, "APPROVAL_EXPIRED", STALE_APPROVAL);
const SWAP_EXPIRED = refusal(409, "SWAP_EXPIRED", "This quote has expired. Ask for a fresh one.");
/** A slot takes about 400 ms. The quote shows only whole seconds left. */
const secondsOfBlocks = (blocks: bigint) => (blocks > 0n ? Math.floor((Number(blocks) * 400) / 1000) : 0);

const expiresAt = (issuedAt: number) => issuedAt + SWAP_LIFETIME_MS;

function quoteSeconds(issuedAt: number, now: number, blocksLeft: bigint) {
  return Math.min(Math.floor((expiresAt(issuedAt) - now) / 1000), secondsOfBlocks(blocksLeft));
}

function expired(issued: IssuedSwap, height: bigint, now: number) {
  return (
    height > issued.validUntil ||
    now >= expiresAt(issued.issuedAt) ||
    !!(issued.sale && !(now / 1000 < issued.sale.quoteExpiresAt))
  );
}

type PlayerSession = StoredSession & { wallet: string };
type Binding = { context?: IssueContext; check?: () => Promise<Refusal | undefined> };
export type Swappable = Binding & {
  s: PlayerSession & { saleAmount: bigint; depositToken: string };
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

export type SaleWithSwap = Binding & {
  s: PlayerSession;
  usdcMint?: string;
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

/** Pre-deploy rows have no approval. An existing ID without a capability flag still requires it. */
function matchesApproval(issue: IssuedSwap, id?: string) {
  return id === undefined ? !issue.approval || issue.approval.required === false : id === issue.approval?.id;
}

type Entry = Swappable | SaleWithSwap;

const SALE_NOT_ISSUED = refusal(
  400,
  "SALE_NOT_ISSUED",
  "This is not the sale Kasor built for this Card. Ask for a fresh quote.",
);
const SWAP_NOT_ISSUED = refusal(
  400,
  "SWAP_NOT_ISSUED",
  "This is not the swap Kasor issued for this sale. Ask for a fresh quote.",
);
/** The wallet signed something other than what it was handed, so a fresh quote would be refused the same way. */
const walletChanged = (kind: "sale" | "swap") =>
  refusal(
    400,
    "WALLET_CHANGED",
    kind === "sale"
      ? "Your wallet changed this sale before signing it, so Kasor did not send it. Nothing was sold."
      : "Your wallet changed this swap before signing it, so Kasor did not send it. No swap was made.",
  );
const saleUsed = refusal(409, "SALE_USED", "This transaction already ended another checkout.");
const swapUsed = refusal(409, "SWAP_USED", "This transaction is another checkout's.");
const combinedUsed = refusal(409, "SALE_USED", "This transaction is another checkout's.");

/** Only a separate swap spends USDC already in the wallet. A combined sale brings its own Quote and proceeds. */
function entryFor(found: Entry, store: CheckoutStore) {
  const { s } = found;
  const { wallet } = s;
  if ("issueSale" in found) {
    const mint = found.usdcMint ?? s.depositToken;
    if (!mint) throw Error("Missing sale destination");
    return {
      combined: true,
      finishing: false,
      pending: s.pendingSale || s.pendingSwap ? SALE_ON_ITS_WAY : undefined,
      build: async () => {
        const issued = await found.issueSale({ wallet, card: found.card, mint });
        return {
          issued,
          inAmount: issued.sale,
          sale: {
            quoteExpiresAt: issued.quoteExpiresAt,
            ...(found.usdcMint ? { usdcOnly: true as const } : {}),
          },
        };
      },
      notIssued: SALE_NOT_ISSUED,
      used: combinedUsed,
      keep: store.saleSwapSent,
    };
  }
  const { saleAmount: usdc, depositToken: mint } = found.s;
  return {
    combined: false,
    // A swap of its own follows a sale that has landed: it is what finishes that checkout.
    finishing: true,
    pending: s.pendingSwap ? SWAP_PENDING : undefined,
    balance: () => swapBlocked(found),
    build: async () => ({
      issued: await found.swaps.issue({ wallet, mint, usdc }),
      inAmount: usdc,
      sale: undefined,
    }),
    notIssued: SWAP_NOT_ISSUED,
    used: swapUsed,
    keep: store.swapSent,
  };
}

export function issuedTransactions(deps: Pick<CheckoutDeps, "store" | "now" | "chain" | "swaps">) {
  const { store, now } = deps;
  const used = (signature: string, error: Refusal) => (store.signatureUsed(signature) ? error : undefined);

  const budget = issueBudget(now);
  const building = new Map<string, Promise<unknown>>();

  function waiting(s: StoredSession): ApprovalWait | undefined {
    const i = s.issuedSwap;
    if (!i || s.pendingSwap || s.unverifiedSwap) return;
    const expiresAt = Math.min(
      i.issuedAt + SWAP_LIFETIME_MS,
      i.sale ? i.sale.quoteExpiresAt * 1000 : Infinity,
    );
    const asOf = now();
    if (expiresAt > asOf)
      return { kind: i.sale ? "sale" : "swap", seconds: Math.ceil((expiresAt - asOf) / 1000), asOf };
  }

  async function active(s: StoredSession) {
    if (s.kind !== "public") return;
    const wait = waiting(s);
    if (!wait || !s.issuedSwap) return;
    const height = await deps.chain?.blockHeight().catch(() => undefined);
    if (height !== undefined && expired(s.issuedSwap, height, now())) return;
    return waiting(s);
  }

  async function approvalBlock(s: StoredSession) {
    const wait = await active(s);
    if (wait)
      return refusal(
        409,
        "APPROVAL_PENDING",
        `A ${wait.kind} approval is open. If you leave it unsigned, try Keep again in ${wait.seconds} ${wait.seconds === 1 ? "second" : "seconds"}. If your wallet shows the request, you can cancel it there.`,
      );
  }

  function remaining(i: IssuedSwap, height: bigint) {
    const secs = quoteSeconds(i.issuedAt, now(), i.validUntil - height);
    return i.sale ? Math.min(secs, Math.floor(i.sale.quoteExpiresAt - now() / 1000)) : secs;
  }

  async function funds(found: Entry, bytes: Uint8Array, fee: number) {
    const sol = found.swaps.sol;
    if (!sol) return { solNeedLamports: fee };
    const result = await sol(found.s.wallet, bytes, fee).catch(() => undefined);
    if (!result) return solUnavailable;
    return result.balance < result.need ? shortSol(result.need) : { solNeedLamports: result.need };
  }

  async function offer(found: Entry, i: IssuedSwap, mode: "build" | "reuse" | "confirm", idAware: boolean) {
    const { s, chain } = found;
    if (!i.offer) return NO_SWAP;
    const { transaction, feeLamports, outAmount, impact } = i.offer;
    const bytes = Buffer.from(transaction, "base64");
    const cost = await funds(found, bytes, feeLamports);
    if ("code" in cost) return cost;
    const height = await chain.blockHeight().catch(() => undefined);
    if (height === undefined) return NO_SWAP;
    const problem = await found.check?.();
    if (problem?.code === "CONTEXT_CHANGED" && mode !== "build" && !store.discardIssue(s)) return undefined;
    if (problem) return problem;
    const validForSecs = remaining(i, height);
    if (expired(i, height, now())) return mode === "confirm" ? stale : SWAP_EXPIRED;
    // A retry by the owner continues the same press, even below the reuse threshold.
    if (mode !== "confirm" && !(validForSecs >= (mode === "build" ? FRESH_MIN_SECONDS : REUSE_MIN_SECONDS)))
      return SWAP_EXPIRED;
    const at = now();
    if (mode !== "confirm") {
      i = { ...i, approval: { id: randomBytes(16).toString("hex"), handedAt: at, required: idAware } };
      const stored = i.sale ? store.issueSaleSwap(s, { ...i, sale: i.sale }, at) : store.issueSwap(s, i, at);
      if (!stored) return undefined;
      const previous = s.issuedSwap;
      if (mode === "build" && previous && !expired(previous, height, at)) {
        console.warn(
          JSON.stringify({
            level: "warn",
            msg: "checkout-issue-replaced",
            session: s.id,
            kind: i.sale ? "sale" : "swap",
            ageMs: at - previous.issuedAt,
            pending: !!(s.pendingSale || s.pendingSwap),
          }),
        );
      }
    } else if (store.get(s.id)?.revision !== s.revision) return undefined;
    return {
      transaction,
      ...(i.approval ? { approvalId: i.approval.id } : {}),
      ...(s.kind === "app" && i.sale ? { sellFor: i.sale.usdcOnly ? "usdc" : "token" } : {}),
      ...cost,
      quote: {
        inAmount: String(i.inAmount),
        outAmount,
        minOut: String(i.minOut),
        validUntil: String(i.validUntil),
        impact,
        feeLamports,
        validForSecs,
      },
    };
  }

  async function build(found: Entry, entry: ReturnType<typeof entryFor>, key: string, idAware: boolean) {
    const issuedAt = now();
    let built: Awaited<ReturnType<typeof entry.build>>;
    try {
      built = await entry.build();
    } catch (error) {
      if (error instanceof SolCheckFailed) {
        budget.remember(key, error.inputs);
        return error.need === undefined ? solUnavailable : shortSol(error.need);
      }
      const reason =
        entry.combined && error instanceof SaleSwapUnfit
          ? SALE_SWAP_UNFIT
          : error instanceof SwapRefused
            ? refusal(503, "NO_SWAP", error.message)
            : NO_SWAP;
      budget.remember(key, reason);
      return reason;
    }
    const { issued, inAmount, sale } = built;
    const messageHash = messageHashOf(issued.transaction);
    if (!messageHash) return NO_SWAP;
    const offerTerms = {
      transaction: Buffer.from(issued.transaction).toString("base64"),
      outAmount: String(sale?.usdcOnly ? inAmount : issued.outAmount),
      impact: sale?.usdcOnly ? 0 : issued.impact,
      feeLamports: issued.feeLamports,
    };
    const answer = await offer(
      found,
      {
        messageHash,
        issuedAt,
        validUntil: issued.validUntil,
        minOut: sale?.usdcOnly ? inAmount : issued.minOut,
        inAmount,
        sale,
        context: found.context,
        offer: offerTerms,
      },
      "build",
      idAware,
    );
    if (answer && "code" in answer && (answer.code === "NOT_ENOUGH_SOL" || answer === solUnavailable))
      budget.remember(key, { bytes: issued.transaction, fee: issued.feeLamports });
    return answer;
  }

  async function quote(
    found: Entry,
    entry: ReturnType<typeof entryFor>,
    approvalId: string | undefined,
    idAware: boolean,
  ) {
    const { s } = found;
    const usdcOnly = "issueSale" in found && !!found.usdcMint;
    const choice = entry.combined ? (usdcOnly ? "usdc" : "token") : "swap";
    const key = budget.key(s, choice, found.context);
    const i = s.issuedSwap;
    const wait = await active(s);
    if (wait || approvalId !== undefined) {
      // Old public tabs confirm a short price by repeating the same secret-only request.
      if (
        !i ||
        (idAware && approvalId === undefined) ||
        !matchesApproval(i, approvalId) ||
        !!i.sale !== entry.combined ||
        !!i.sale?.usdcOnly !== usdcOnly
      ) {
        if (!wait) return stale;
        return refusal(409, "APPROVAL_PENDING", approvalWords(wait.kind, wait.seconds));
      }
      const blocked = await entry.balance?.();
      if (blocked) return blocked;
      return offer(found, i, "confirm", idAware);
    }
    const blocked = await entry.balance?.();
    if (blocked) return blocked;
    if (
      i?.offer &&
      s.kind === "app" &&
      !!i.sale === entry.combined &&
      !!i.sale?.usdcOnly === usdcOnly &&
      !(found.context && differs(s, found.context))
    ) {
      // App sessions have no buyer secret. Reuse eligible bytes but give each new press its own ID.
      const existing = await offer(found, i, "reuse", idAware);
      if (existing !== SWAP_EXPIRED) return existing;
    }
    const previous = budget.previous(key);
    if (previous) {
      if ("code" in previous) return previous;
      // Fee and rent depend on the message. Recheck the wallet before asking for another route.
      const cost = await funds(found, previous.bytes, previous.fee);
      if ("code" in cost) return cost;
      budget.forget(key);
    }
    if (store.get(s.id)?.revision !== s.revision) return undefined;
    const release = budget.start(s, entry.finishing);
    if (typeof release !== "function") return release;
    const answer = await build(found, entry, key, idAware);
    if (answer === undefined) release();
    return answer;
  }

  function issueEntry(load: Load<Entry>, approvalId: string | undefined, idAware: boolean) {
    return retry(load, async (found) => {
      const { s } = found;
      const entry = entryFor(found, store);
      if (entry.pending) return entry.pending;
      // Serialize choice and reuse together. A waiter must reload and authorize the winning revision.
      const busy = building.get(s.id);
      if (busy) {
        await busy;
        return undefined;
      }
      const result = quote(found, entry, approvalId, idAware);
      building.set(s.id, result);
      try {
        return await result;
      } finally {
        building.delete(s.id);
      }
    });
  }

  async function keep<T extends Entry>(
    found: T,
    signed: string,
    proof: Awaited<ReturnType<typeof signedCopy>>,
    approvalId?: string,
  ) {
    const { s, swaps, chain } = found;
    const entry = entryFor(found, store);
    if (!proof) {
      return refusal(
        400,
        "NOT_SIGNED",
        `The ${entry.combined ? "sale" : "swap"} is not signed by this checkout's wallet.`,
      );
    }
    if (entry.pending) return entry.pending;
    const issued = s.issuedSwap;
    if (!issued || !!issued.sale !== entry.combined) {
      console.warn(
        JSON.stringify({
          level: "warn",
          msg: "checkout-issue-absent",
          code: entry.notIssued.code,
          session: s.id,
          ended: s.ended,
          revision: s.revision,
          stored: issued ? (issued.sale ? "sale" : "swap") : "none",
        }),
      );
      return approvalId ? stale : entry.notIssued;
    }
    let extraFeeLamports = 0;
    if (issued.messageHash !== proof.messageHash) {
      const offered = issued.offer && new Uint8Array(Buffer.from(issued.offer.transaction, "base64"));
      const added =
        offered && messageHashOf(offered) === issued.messageHash
          ? walletAdditions(offered, proof.bytes)
          : undefined;
      if (!added || "refused" in added) {
        // Only the approval this issue was handed for, compared with that issue, shows the wallet changed it.
        const changed = !!added && !!approvalId && approvalId === issued.approval?.id;
        const code = changed ? "WALLET_CHANGED" : entry.notIssued.code;
        logMessageMismatch(code, s.id, issued.offer?.transaction, proof.bytes, added?.refused);
        if (approvalId && approvalId !== issued.approval?.id) return stale;
        if (approvalId && !store.discardIssue(s)) return undefined;
        return changed ? walletChanged(entry.combined ? "sale" : "swap") : entry.notIssued;
      }
      extraFeeLamports = added.extraFeeLamports;
    }
    if (!matchesApproval(issued, approvalId)) return s.kind === "app" && approvalId ? stale : entry.notIssued;
    const discard = (why: Refusal) => (store.discardIssue(s) ? why : undefined);
    if (!waiting(s)) return discard(stale);
    const blocked = await entry.balance?.();
    if (blocked) return blocked.code === "SALE_FUNDS_SHORT" ? discard(blocked) : blocked;
    if (issued.offer) {
      const cost = await funds(found, proof.bytes, issued.offer.feeLamports + extraFeeLamports);
      if ("code" in cost) return cost.code === "NOT_ENOUGH_SOL" ? discard(cost) : cost;
    }
    let height: bigint;
    try {
      height = await chain.blockHeight();
    } catch {
      return refusal(503, "CHAIN_UNREACHABLE", "The chain can't be read right now. Try again in a moment.");
    }
    const problem = await found.check?.();
    if (expired(issued, height, now())) return discard(stale);
    if (problem) return problem.code === "CONTEXT_CHANGED" ? discard(problem) : problem;
    const conflict = used(proof.signature, entry.used);
    if (conflict) return discard(conflict);
    const attempt = { signature: proof.signature, validUntil: issued.validUntil, bytes: signed };
    if (!entry.keep(s, attempt, now())) return undefined;
    await send(swaps, proof.bytes);
    // Refresh would settle and resend at once. Read only the stored row here.
    return { ...found, s: { ...(store.get(s.id) as StoredSession), wallet: s.wallet } };
  }

  function accept<T extends Swappable>(load: Load<T>, signed: string, approvalId?: string) {
    return retry(load, async (found) => {
      const proof = await signedCopy(signed, found.s.wallet);
      if (proof && found.s.pendingSwap?.signature === proof.signature)
        return found.s.issuedSwap &&
          matchesApproval(found.s.issuedSwap, approvalId) &&
          !found.s.issuedSwap.sale
          ? found
          : SWAP_NOT_ISSUED;
      return keep(found, signed, proof, approvalId);
    });
  }

  function acceptSale<T extends { s: PlayerSession }>(
    load: Load<T>,
    prepare: (loaded: T) => Promise<SaleWithSwap | Refusal>,
    signed: string,
    approvalId?: string,
  ) {
    return retry(load, async (loaded) => {
      const { s } = loaded;
      const proof = await signedCopy(signed, s.wallet);
      // A repeat can arrive after finalization, when the Card has already sold.
      if (proof && s.pendingSwap?.signature === proof.signature)
        return s.issuedSwap?.sale && matchesApproval(s.issuedSwap, approvalId)
          ? { done: false, session: loaded }
          : SALE_NOT_ISSUED;
      if (proof && s.ended === "sold" && s.saleSignature === proof.signature)
        return { done: true, session: loaded };
      const found = await prepare(loaded);
      if ("code" in found) return found;
      const kept = await keep(found, signed, proof, approvalId);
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
    if (
      !chain ||
      !swaps ||
      !pending?.validUntil ||
      !issued ||
      (!mint && !issued.sale?.usdcOnly) ||
      !!issued.sale !== combined
    )
      return s;
    const { signature, validUntil, bytes } = pending;
    const destination = issued.sale?.usdcOnly ? NETWORKS[s.network].usdcMint : mint;
    if (!destination) return s;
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
    const proof = combined
      ? await kind.sale(signature, destination, issued)
      : await kind.swap(signature, destination);
    if (!proof) return s;
    if ("failed" in proof) return reread(store.swapNotLanded(s, at));
    if ("reason" in proof) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "checkout-settlement-unverified",
          session: s.id,
          kind: combined ? "sale" : "swap",
          signature,
          reason: proof.reason,
        }),
      );
      return reread(store.swapUnverified(s, { signature, reason: proof.reason }, at));
    }
    const swap = { signature, mint: destination, amount: proof.amount, decimals: proof.decimals };
    return reread(
      proof.slot !== undefined
        ? store.soldAndSwapped(
            s,
            { signature, amount: issued.inAmount, slot: proof.slot },
            issued.sale?.usdcOnly ? null : swap,
            at,
          )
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
      // A finalized sale is a fact. Registering a pending sale must not preempt the wallet.
      if ("pending" in proof && !repeat) {
        const wait = await active(s);
        if (wait) return refusal(409, "APPROVAL_PENDING", approvalWords(wait.kind, wait.seconds));
      }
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
    approvalBlock,
    waiting,
    issue: (load: Load<Swappable>, id?: string, idAware = true) => issueEntry(load, id, idAware),
    issueSale: (load: Load<SaleWithSwap>, id?: string, idAware = true) => issueEntry(load, id, idAware),
    accept,
    acceptSale,
    report,
    settleReported,
    settle: (s: StoredSession, swap: SwapProof) => settleIssued(s, { swap }),
    settleSale: (s: StoredSession, sale: SaleProof) => settleIssued(s, { sale }),
  };
}
