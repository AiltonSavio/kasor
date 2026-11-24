export type PredictKind = "sports" | "crypto" | "round";

/** A market must close at least this long before the Loan's Deadline, so its result can post before the Card is sold. */
export const MIN_GAP_SECONDS = 24n * 3600n;

/**
 * Whether a market may be offered on a Loan. Unix seconds throughout. A market that has closed (or closes this second) is
 * never offered. The 15-minute and 5-minute BTC rounds pay out to the wallet within minutes, so they are offered at any
 * time; every other market must close no later than the Deadline minus 24 hours, which leaves a Loan with under 24 hours
 * to run with rounds only.
 */
export function shownForLoan(input: {
  kind: PredictKind;
  closeTime: bigint;
  now: bigint;
  deadline: bigint;
  /** The gap before the Deadline; the sandbox, whose Loans last minutes, passes a short one. */
  gap?: bigint;
}): boolean {
  if (input.closeTime <= input.now) return false;
  if (input.kind === "round") return true;
  return input.closeTime <= input.deadline - (input.gap ?? MIN_GAP_SECONDS);
}
