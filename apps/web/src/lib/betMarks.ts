/** The Player's bets' profit or loss by Card, as last read. */
export type BetMarks = Record<string, bigint>;

/**
 * The marks after one read of a bet: the new figure replaces the old one, and a read that found no figure removes it, so the
 * list shows nothing rather than a stale number.
 */
export function withBetMark(marks: BetMarks, card: string, pnl: bigint | null): BetMarks {
  const next = { ...marks };
  if (pnl === null) delete next[card];
  else next[card] = pnl;
  return next;
}
