/** The Pool-wide figures the cap on open principal reads from the Config, in USDC base units. */
export type DrawTotals = {
  outstandingPrincipal: bigint;
  forfeitedUnpaid: bigint;
  maxOutstanding: bigint;
};

/** What the cap leaves for a new Draw, counting only open Loans. */
export function openAllowance(t: DrawTotals): bigint {
  const left = t.maxOutstanding - t.outstandingPrincipal;
  return left > 0n ? left : 0n;
}

/** What the cap leaves once forfeited principal not yet paid back counts too: the lower, stricter figure. */
export function totalAllowance(t: DrawTotals): bigint {
  const left = t.maxOutstanding - t.outstandingPrincipal - t.forfeitedUnpaid;
  return left > 0n ? left : 0n;
}

export type DrawBinding = "card" | "loan" | "total" | "pool";

/**
 * The most one Draw can be and which limit sets it: the share of the Card's Buyback Price, the largest single Loan, what the Pool's
 * total cap leaves, or what the Pool holds. A limit that was not read is left out. When limits tie, the Card's is named first, so
 * a reason is only given when something other than the Card is strictly lower.
 */
export function drawCeiling(input: {
  cardShare: bigint;
  maxLoan: bigint;
  totals?: DrawTotals;
  poolFunds?: bigint;
}): { max: bigint; binding: DrawBinding } {
  let best: { max: bigint; binding: DrawBinding } = { max: input.cardShare, binding: "card" };
  const consider = (max: bigint | undefined, binding: DrawBinding) => {
    if (max !== undefined && max < best.max) best = { max, binding };
  };
  consider(input.maxLoan, "loan");
  consider(input.totals ? totalAllowance(input.totals) : undefined, "total");
  consider(input.poolFunds, "pool");
  return best;
}
