/**
 * Whether a read of the Card may replace the screen. While a borrow's wait is on the stage the screen changes only by the hand-over
 * after its result: a read that lands meanwhile and finds the Loan already open (a slow read from before the run, or one started
 * by the run's own transactions) would swap in the live Card and take the result, "Bet placed" and its plate, away unseen.
 */
export function readMayLand(next: { kind: string }, waiting: boolean): boolean {
  return !waiting || next.kind === "owned";
}
