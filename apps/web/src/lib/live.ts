import { formatOwed, formatUsdc } from "./money";

/** "2d 21h 14m" while days remain, "14m 20s" under an hour, "Deadline passed" at zero. */
export function formatCountdown(seconds: bigint): string {
  if (seconds <= 0n) return "Deadline passed";
  const total = Number(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

export type ReclaimOutcome = { headline: string; line: string; net: bigint };

/**
 * What the Player ends with after Reclaim: the Card back, the borrow fee paid, and the trade's result. The trade is practice,
 * so its profit is not money the Player keeps and its loss is not money they lost: the sentence says the result and that it was
 * not paid, never "you keep $5.70". The walk-through: a $6.00 practice gain and a $0.30 fee read "You keep Glimmer Otter. The
 * borrow fee was $0.30. The practice trade ended at +$6.00, which is not paid to your wallet."
 */
export function reclaimOutcome(input: {
  cardName: string;
  pnl: bigint;
  fee: bigint;
  /** The Loan carried a bet, whose result is its own block on the receipt: only the borrow fee is said here. */
  bet?: boolean;
}): ReclaimOutcome {
  const kept = `You keep ${input.cardName}. The borrow fee was ${formatOwed(input.fee)}.`;
  if (input.bet) return { headline: "Card returned", net: -input.fee, line: kept };
  const pnl = input.pnl < 0n ? -input.pnl : input.pnl;
  // A result that rounds to $0 is neither a gain nor a loss: no sign, and nothing moved either way.
  if (formatUsdc(pnl) === formatUsdc(0n))
    return {
      headline: "Card returned",
      net: input.pnl - input.fee,
      line: `${kept} The practice trade ended at ${formatUsdc(0n)}, so nothing was paid to or taken from your wallet.`,
    };
  return {
    headline: "Card returned",
    net: input.pnl - input.fee,
    line:
      input.pnl >= 0n
        ? `${kept} The practice trade ended at +${formatUsdc(pnl)}, which is not paid to your wallet.`
        : `${kept} The practice trade ended at −${formatUsdc(pnl)}, which is not taken from your wallet.`,
  };
}
