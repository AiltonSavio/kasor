import type { GetBlockHeightApi, GetSignatureStatusesApi, Rpc, Signature } from "@solana/kit";

/**
 * What the chain says of a signature it has seen. Only a confirmed or finalized answer is final: a status seen before that,
 * a success or a refusal, may be on a fork that is dropped, and the transaction can still land, or land differently.
 */
export type SeenStatus = { seen: "unconfirmed" } | { seen: "landed" } | { seen: "refused"; err: unknown };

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
    return { seen: "unconfirmed" };
  return status.err ? { seen: "refused", err: status.err } : { seen: "landed" };
}

const decided = (status: SeenStatus): AttemptOutcome => {
  if (status.seen === "landed") return { outcome: "landed" };
  if (status.seen === "refused") return { outcome: "not-landed", why: "refused", err: status.err };
  return { outcome: "unknown", seen: true };
};

/**
 * What became of an attempt, from one look at the chain. A signature the chain has not seen did not land only once its
 * blockhash has expired and one more read still does not show it, since it may have landed between the two reads.
 */
export async function resolveAttempt(attempt: Attempt, chain: AttemptChain): Promise<AttemptOutcome> {
  const status = await chain.status(attempt.signature);
  if (status) return decided(status);
  const { lastValidBlockHeight } = attempt;
  if (lastValidBlockHeight === undefined || (await chain.blockHeight()) <= lastValidBlockHeight)
    return { outcome: "unknown", seen: false };
  const again = await chain.status(attempt.signature);
  return again ? decided(again) : { outcome: "not-landed", why: "expired" };
}

/** Looks at an attempt up to `looks` times, `everyMs` apart, until the chain decides it. Still unknown after the last look: unknown. */
export async function waitForAttempt(
  attempt: Attempt,
  chain: AttemptChain,
  wait: { looks: number; everyMs: number; sleep: (ms: number) => Promise<void> },
): Promise<AttemptOutcome> {
  let outcome = await resolveAttempt(attempt, chain);
  for (let look = 1; look < wait.looks && outcome.outcome === "unknown"; look++) {
    await wait.sleep(wait.everyMs);
    outcome = await resolveAttempt(attempt, chain);
  }
  return outcome;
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
