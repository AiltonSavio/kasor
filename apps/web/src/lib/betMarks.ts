export type BetMarks = Record<string, bigint>;

export function withBetMark(marks: BetMarks, card: string, pnl: bigint | null): BetMarks {
  const next = { ...marks };
  if (pnl === null) delete next[card];
  else next[card] = pnl;
  return next;
}
