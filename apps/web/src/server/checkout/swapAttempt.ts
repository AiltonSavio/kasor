import { type AttemptChain, resolveAttempt, seenStatus } from "@kasor/sdk";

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
