import { formatUsdc } from "./money";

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
 * What the Player ends with after Reclaim: the Card back, and the simulated trade's profit or loss less the fee.
 * The walk-through: a $6.00 gain and a $0.30 fee leave "You keep Glimmer Otter and $5.70".
 */
export function reclaimOutcome(input: {
  cardName: string;
  pnl: bigint;
  fee: bigint;
  /** The Loan carried a bet, whose result is its own line on the receipt: only the borrow fee is known here, so it is never folded into a cost. */
  bet?: boolean;
}): ReclaimOutcome {
  if (input.bet) {
    return {
      headline: "Card returned",
      net: -input.fee,
      line: `You keep ${input.cardName}. The borrow fee was ${formatUsdc(input.fee)}.`,
    };
  }
  const net = input.pnl - input.fee;
  return {
    headline: "Card returned",
    net,
    line:
      net >= 0n
        ? `You keep ${input.cardName} and ${formatUsdc(net)}`
        : `You keep ${input.cardName}. The trade and the fee cost ${formatUsdc(-net)}`,
  };
}

export type SettleOutcome = { headline: string; line: string; receive: bigint };

/** What the Player receives when the Card is sold: the buyback price less what was owed; never below zero. */
export function settleOutcome(input: { price: bigint; owed: bigint }): SettleOutcome {
  const receive = input.price > input.owed ? input.price - input.owed : 0n;
  return { headline: "Card sold", receive, line: `You receive ${formatUsdc(receive)}` };
}
