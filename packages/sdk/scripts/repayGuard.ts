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

/** Parses USDC text such as "30" or "30.25" (up to 6 decimals) straight to base units, with no floating point. */
export function parseUsdc(text: string | undefined, name: string): bigint {
  if (!text || !/^\d+(\.\d{1,6})?$/.test(text)) {
    throw new Error(`${name} is required: USDC with up to 6 decimals`);
  }
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

/**
 * The operator states the forfeited total they expect to still be unpaid. A repayment that already confirmed lowered the
 * real total, so a blind rerun of the same command no longer matches and is refused.
 */
export function totalMatches(expected: bigint, actual: bigint): { ok: true } | { ok: false; reason: string } {
  if (expected === actual) return { ok: true };
  return {
    ok: false,
    reason: `the Config's forfeited_unpaid is ${actual} base units, not the ${expected} you expected: an earlier repayment may have landed. Read the signature before sending anything.`,
  };
}
