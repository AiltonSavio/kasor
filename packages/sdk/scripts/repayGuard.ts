/** What the repayment script wrote to its state file before it sent a transaction. */
export type RepayAttempt = {
  signature: string;
  amount: string;
  lastValidBlockHeight: string;
};

/** What the chain said about that signature the last time it was asked. */
export type AttemptStatus = "confirmed" | "failed" | "unknown";

/**
 * A second repayment may be built only when the first is resolved: confirmed, failed, or unknown with a blockhash that
 * has expired (so it can never land). While it is unknown and still valid, it may yet land, and a second payment would
 * pay the same amount twice.
 */
export function mayBuildAnother(
  attempt: RepayAttempt | undefined,
  status: AttemptStatus,
  currentBlockHeight: bigint,
): { ok: true } | { ok: false; reason: string } {
  if (!attempt) return { ok: true };
  if (status === "confirmed" || status === "failed") return { ok: true };
  if (currentBlockHeight > BigInt(attempt.lastValidBlockHeight)) return { ok: true };
  return {
    ok: false,
    reason: `the repayment ${attempt.signature} of ${attempt.amount} base units is not resolved: not confirmed and its blockhash is still valid (until block ${attempt.lastValidBlockHeight}). Read the Config's forfeited total and the signature before sending anything else.`,
  };
}
