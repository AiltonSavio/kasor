/** Why a wallet with money owed is left out of this round of payouts. */
export type Skip =
  | "below-minimum"
  | "no-usdc-account"
  | "switched-off"
  | "unverified-rows"
  | "payout-in-flight"
  | "is-the-payer";

export type Partner = {
  wallet: string;
  /** Everything the record owes this wallet, in USDC base units, counting only rows the chain confirmed. */
  owed: bigint;
  /** What the record owes it on rows the chain did not confirm: never paid, and shown as a fault. */
  unverified: bigint;
  /** What recorded payouts have paid it. */
  paid: bigint;
  /** What a payout sent but not yet recorded would pay it. */
  inFlight: bigint;
  hasUsdcAccount: boolean;
  switchedOff: boolean;
};

export type Line = { wallet: string; amount: bigint };
export type Plan = { pay: Line[]; skipped: (Line & { why: Skip })[] };

/** A legacy-size transaction holds the memo and this many transfers with room to spare (measured by a test). */
export const TRANSFERS_PER_TRANSACTION = 18;

/**
 * This round's payouts: every wallet still owed at least the minimum is paid everything it is still owed. A wallet is
 * left for a later round, with the reason, when it has no USDC account to receive into, is switched off, has rows the
 * chain did not confirm, already has a payout in flight, or is the paying wallet itself.
 */
export function payoutPlan(partners: Partner[], rules: { minimum: bigint; payer?: string }): Plan {
  const plan: Plan = { pay: [], skipped: [] };
  for (const p of [...partners].sort((a, b) => (a.wallet < b.wallet ? -1 : 1))) {
    const amount = p.owed - p.paid - p.inFlight;
    if (amount <= 0n && p.unverified === 0n) continue;
    const why: Skip | undefined =
      p.unverified > 0n
        ? "unverified-rows"
        : p.switchedOff
          ? "switched-off"
          : p.inFlight > 0n
            ? "payout-in-flight"
            : p.wallet === rules.payer
              ? "is-the-payer"
              : amount < rules.minimum
                ? "below-minimum"
                : !p.hasUsdcAccount
                  ? "no-usdc-account"
                  : undefined;
    if (why) plan.skipped.push({ wallet: p.wallet, amount: amount > 0n ? amount : 0n, why });
    else plan.pay.push({ wallet: p.wallet, amount });
  }
  return plan;
}

export function inRounds<T>(lines: T[], size = TRANSFERS_PER_TRANSACTION): T[][] {
  const rounds: T[][] = [];
  for (let i = 0; i < lines.length; i += size) rounds.push(lines.slice(i, i + size));
  return rounds;
}
