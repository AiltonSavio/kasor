import type { BetState } from "./predict/state";
import { betSummary, type PlacedBet } from "./predict/store";
import { betIsOver } from "./predict/words";

/** A bet that is over stays listed this long after its market closed, so its result can be read. */
export const OVER_BET_SHOWN_SECONDS = 3n * 86_400n;

const refKey = (ref: { card: string; loanNumber: bigint }) => `${ref.card}:${ref.loanNumber}`;

/**
 * The bets Your Cards lists on their own: those whose Loan is no longer open. A bet is placed with a Loan and the Card's row
 * carries it only while that Loan is drawn; once the Loan is repaid or the Card is sold the bet is still the Player's, with a
 * result still to come and perhaps winnings to claim, and nothing on the chain points to it any more. (Seeker run 2026-11-26:
 * two receipts said "your bet is still open" and no screen led to either bet.)
 */
export function looseBets(
  bets: readonly PlacedBet[],
  openLoans: readonly { card: string; loanNumber: bigint }[],
): PlacedBet[] {
  const open = new Set(openLoans.map(refKey));
  return bets.filter((bet) => !open.has(refKey(bet)));
}

/** Whether a loose bet is still listed: always until it is over, and for three days after its market closed once it is. */
export function showsLooseBet(bet: PlacedBet, state: BetState | undefined, now: bigint): boolean {
  if (!state || !betIsOver(state)) return true;
  return now < betSummary(bet).closeTime + OVER_BET_SHOWN_SECONDS;
}
