import type { BetState } from "./predict/state";
import { betIsOver } from "./predict/state";
import { betSummary, type PlacedBet } from "./predict/store";

export const OVER_BET_SHOWN_SECONDS = 3n * 86_400n;

const refKey = (ref: { card: string; loanNumber: bigint }) => `${ref.card}:${ref.loanNumber}`;

export function looseBets(
  bets: readonly PlacedBet[],
  openLoans: readonly { card: string; loanNumber: bigint }[],
): PlacedBet[] {
  const open = new Set(openLoans.map(refKey));
  return bets.filter((bet) => !open.has(refKey(bet)));
}

export function showsLooseBet(bet: PlacedBet, state: BetState | undefined, now: bigint): boolean {
  if (!state || !betIsOver(state)) return true;
  return now < betSummary(bet).closeTime + OVER_BET_SHOWN_SECONDS;
}
