/** What the chain answers for one signature, its history searched; null when it has never seen it. */
type Seen = { confirmationStatus: string | null; err: unknown } | null;

export type SwapAttemptChain = {
  status(signature: string): Promise<Seen>;
  /** The chain's finalized block height. */
  finalizedHeight(): Promise<bigint>;
};

export type SwapAttempt = "landed" | "refused" | "expired" | "unknown";

const decided = (seen: Seen): SwapAttempt | undefined =>
  seen?.confirmationStatus === "finalized" ? (seen.err == null ? "landed" : "refused") : undefined;

/**
 * Where a swap the server sent stands. Unlike the SDK's `resolveAttempt`, only finalized answers count: a swap spends
 * the sale's USDC, so a failure seen on a fork that may still be rolled back must not let another swap start. An
 * unseen signature is over only once the finalized height has passed its last valid height and a second read still
 * finds nothing.
 */
export async function settleAttempt(
  signature: string,
  validUntil: bigint,
  chain: SwapAttemptChain,
): Promise<SwapAttempt> {
  const seen = await chain.status(signature);
  if (seen) return decided(seen) ?? "unknown";
  if ((await chain.finalizedHeight()) <= validUntil) return "unknown";
  const again = await chain.status(signature);
  if (again) return decided(again) ?? "unknown";
  return "expired";
}
