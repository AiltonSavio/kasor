import type { Referral } from "./store";

export type ReferralTotal = {
  code: string;
  rips: number;
  /** What the referred Players paid for packs, in USDC base units. */
  ripVolume: bigint;
  borrows: number;
  /** The principal of the referred Draws. */
  borrowed: bigint;
  /** The Draw fees as attested: assessed, not necessarily collected (a forfeited Loan's fee is not). */
  fees: bigint;
};

/** Each code's credited activity that completed in [from, to), in ms: what a payout for that period is worked out from. */
export function referralTotals(referrals: Referral[], period: { from: number; to: number }): ReferralTotal[] {
  const totals = new Map<string, ReferralTotal>();
  for (const r of referrals) {
    if (r.status !== "credited" || r.convertedAt === null) continue;
    if (r.convertedAt < period.from || r.convertedAt >= period.to) continue;
    const t = totals.get(r.code) ?? {
      code: r.code,
      rips: 0,
      ripVolume: 0n,
      borrows: 0,
      borrowed: 0n,
      fees: 0n,
    };
    if (r.kind === "rip") {
      t.rips++;
      t.ripVolume += r.amount ?? 0n;
    } else {
      t.borrows++;
      t.borrowed += r.amount ?? 0n;
      t.fees += r.fee ?? 0n;
    }
    totals.set(r.code, t);
  }
  return [...totals.values()].sort((a, b) => a.code.localeCompare(b.code));
}
