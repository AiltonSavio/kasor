// Measurement only: an SDK-only change.
import type { GetBlockHeightApi, GetSignatureStatusesApi, Rpc, Signature } from "@solana/kit";

/**
 * What the chain says of a signature it has seen. Only a confirmed or finalized answer is final: a status seen before that,
 * a success or a refusal, may be on a fork that is dropped, and the transaction can still land, or land differently.
 */
export type SeenStatus =
  | { status: "unconfirmed" }
  | { status: "landed" }
  | { status: "refused"; err: unknown };

/** A transaction that was signed and may have been sent. Without its last valid block height it can never be called expired. */
export type Attempt = { signature: string; lastValidBlockHeight?: bigint };

export type AttemptOutcome =
  | { outcome: "landed" }
  | { outcome: "not-landed"; why: "refused"; err: unknown }
  | { outcome: "not-landed"; why: "expired" }
  /** Not decided yet: ask again later. `seen` says whether the chain has it at all. */
  | { outcome: "unknown"; seen: boolean };

/** The two reads an attempt is settled with. Either may throw when the chain cannot be asked. */
export type AttemptChain = {
  /** The signature's status, from the history too, or undefined when the chain has not seen it. */
  status: (signature: string) => Promise<SeenStatus | undefined>;
  blockHeight: () => Promise<bigint>;
};

/** One entry of `getSignatureStatuses`, as `SeenStatus`. */
export function seenStatus(
  status: { err: unknown; confirmationStatus?: string | null } | null | undefined,
): SeenStatus | undefined {
  if (!status) return undefined;
  if (status.confirmationStatus !== "confirmed" && status.confirmationStatus !== "finalized")
    return { status: "unconfirmed" };
  return status.err ? { status: "refused", err: status.err } : { status: "landed" };
}

const outcomeOf = (seen: SeenStatus): AttemptOutcome => {
  if (seen.status === "landed") return { outcome: "landed" };
  if (seen.status === "refused") return { outcome: "not-landed", why: "refused", err: seen.err };
  return { outcome: "unknown", seen: true };
};

/**
 * What became of an attempt, from one look at the chain. A signature the chain has not seen did not land only once its
 * blockhash has expired and one more read still does not show it, since it may have landed between the two reads.
 */
export async function resolveAttempt(attempt: Attempt, chain: AttemptChain): Promise<AttemptOutcome> {
  const first = await chain.status(attempt.signature);
  if (first) return outcomeOf(first);
  const { lastValidBlockHeight } = attempt;
  if (lastValidBlockHeight === undefined || (await chain.blockHeight()) <= lastValidBlockHeight)
    return { outcome: "unknown", seen: false };
  const again = await chain.status(attempt.signature);
  return again ? outcomeOf(again) : { outcome: "not-landed", why: "expired" };
}

const LOOK_EVERY_MS = 1000;
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How long to keep looking at an attempt the chain has not decided. */
export type AttemptWait = {
  /** Whether to look again after `looks` looks that left it unknown: a number of looks, or a deadline. */
  more: (looks: number) => boolean;
  /**
   * A look the chain could not answer (a read threw) says nothing about the attempt: with this, it is asked again `everyMs`
   * later, and the read's error is thrown only after `most` such looks in a row. Without it the first one throws.
   */
  failedLooks?: { most: number; everyMs: number };
  /** Replaces the wait between two looks; for tests. */
  sleep?: (ms: number) => Promise<void>;
};

/** Looks at an attempt once a second until the chain decides it or `wait.more` says to stop: then it is still unknown. */
export async function waitForAttempt(
  attempt: Attempt,
  chain: AttemptChain,
  wait: AttemptWait,
): Promise<AttemptOutcome> {
  const sleep = wait.sleep ?? realSleep;
  let failed = 0;
  for (let looks = 1; ; looks++) {
    let outcome: AttemptOutcome;
    try {
      outcome = await resolveAttempt(attempt, chain);
      failed = 0;
    } catch (error) {
      if (!wait.failedLooks || ++failed >= wait.failedLooks.most) throw error;
      await sleep(wait.failedLooks.everyMs);
      continue;
    }
    if (outcome.outcome !== "unknown" || !wait.more(looks)) return outcome;
    await sleep(LOOK_EVERY_MS);
  }
}

/**
 * `AttemptChain` on an RPC. `history` also searches the ledger, for an attempt looked at long after it was sent; `recent` reads
 * the node's recent statuses only, which is enough, and cheaper, while waiting on a transaction just sent.
 */
export function rpcAttemptChain(
  rpc: Rpc<GetSignatureStatusesApi & GetBlockHeightApi>,
  search: "recent" | "history",
): AttemptChain {
  return {
    status: async (signature) => {
      const { value } = await rpc
        .getSignatureStatuses([signature as Signature], { searchTransactionHistory: search === "history" })
        .send();
      return seenStatus(value[0]);
    },
    blockHeight: () => rpc.getBlockHeight({ commitment: "confirmed" }).send(),
  };
}
