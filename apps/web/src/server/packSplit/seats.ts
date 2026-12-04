import type { SplitSummary } from "@/lib/packSplit/types";

/**
 * The splits a Player holds an answer in: the ones on chain, and the decided ones on file until their own last
 * deadline. A split on both lists is given as decided, since only that one says which Card came out.
 */
export function splitsWithSeat(
  player: string,
  live: readonly SplitSummary[],
  decided: readonly SplitSummary[],
  now: number,
): SplitSummary[] {
  const seated = (s: SplitSummary) => s.answers.some((a) => a.holder === player);
  const results = decided.filter((s) => seated(s) && s.decideDeadline > now);
  const told = new Set(results.map((s) => s.address));
  return [...live.filter((s) => seated(s) && !told.has(s.address)), ...results];
}
