import type { SimBet } from "./sim";

const CENT = 10_000n;
const BPS = 10_000n;

/** What a bet would be bought at: the price of a contract, how many it buys, what they pay if right, and the fee. */
export type BetTerms = {
  /** One contract's price in USD micro-units, when the source gives one. */
  priceUsd: bigint | null;
  contractsMicro: bigint;
  /** A dollar a contract. */
  payoutUsd: bigint;
  feeUsd: bigint | null;
};

/** The terms the ticket showed when the Player pressed Place bet, with the least payout they agreed to without being asked again. */
export type AcceptedTerms = BetTerms & { minPayoutUsd: bigint };

/**
 * How far the payout may fall from the one shown before the Player is asked again: 3%. A prediction market moves by a cent at
 * a time, which near 50 cents is 2% of the payout, so one tick passes and anything more is put to the Player.
 */
export const MIN_PAYOUT_BPS = 9_700n;
/** A fee may be this much above the one shown before the Player is asked again. */
const FEE_SLACK = CENT;

/** The least payout that goes ahead without asking: 97% of the one shown, in whole cents, rounded down. */
export function minPayoutFor(payoutUsd: bigint): bigint {
  return ((payoutUsd * MIN_PAYOUT_BPS) / BPS / CENT) * CENT;
}

export function acceptTerms(terms: BetTerms): AcceptedTerms {
  return { ...terms, minPayoutUsd: minPayoutFor(terms.payoutUsd) };
}

/**
 * Whether what is offered now is still what the Player accepted: the payout is at or above their minimum and the fee is not more
 * than a cent higher. Better terms always hold. Nothing accepted, or a fee that was never shown, never holds: the Player is asked.
 */
export function termsHold(accepted: AcceptedTerms | undefined, offered: BetTerms): boolean {
  if (!accepted || accepted.feeUsd === null || offered.feeUsd === null) return false;
  return offered.payoutUsd >= accepted.minPayoutUsd && offered.feeUsd <= accepted.feeUsd + FEE_SLACK;
}

/** A sandbox bet's own terms. */
export function simTerms(bet: Pick<SimBet, "priceUsd" | "contractsMicro" | "feeMicro">): BetTerms {
  return {
    priceUsd: bet.priceUsd,
    contractsMicro: bet.contractsMicro,
    payoutUsd: bet.contractsMicro,
    feeUsd: bet.feeMicro,
  };
}
