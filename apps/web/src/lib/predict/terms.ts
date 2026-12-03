import type { SimBet } from "./sim";

const CENT = 10_000n;
const BPS = 10_000n;

export type BetTerms = {
  priceUsd: bigint | null;
  contractsMicro: bigint;
  payoutUsd: bigint;
  feeUsd: bigint | null;
};

export type AcceptedTerms = BetTerms & { minPayoutUsd: bigint };

export const MIN_PAYOUT_BPS = 9_700n;
const FEE_SLACK = CENT;

export function minPayoutFor(payoutUsd: bigint): bigint {
  return ((payoutUsd * MIN_PAYOUT_BPS) / BPS / CENT) * CENT;
}

export function acceptTerms(terms: BetTerms): AcceptedTerms {
  return { ...terms, minPayoutUsd: minPayoutFor(terms.payoutUsd) };
}

export function termsHold(accepted: AcceptedTerms | undefined, offered: BetTerms): boolean {
  if (!accepted || accepted.feeUsd === null || offered.feeUsd === null) return false;
  return offered.payoutUsd >= accepted.minPayoutUsd && offered.feeUsd <= accepted.feeUsd + FEE_SLACK;
}

export function simTerms(bet: Pick<SimBet, "priceUsd" | "contractsMicro" | "feeMicro">): BetTerms {
  return {
    priceUsd: bet.priceUsd,
    contractsMicro: bet.contractsMicro,
    payoutUsd: bet.contractsMicro,
    feeUsd: bet.feeMicro,
  };
}
