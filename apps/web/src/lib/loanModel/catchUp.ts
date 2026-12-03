import type { OpenLoan } from "../loans";

/**
 * What this screen just saw land on chain. A read that does not show it yet comes from a node
 * that is behind, not from the truth.
 * - `borrow`: a Draw (with this Loan number, when known).
 * - `ripped`: a rip that gave the viewer this Card.
 */
export type Landed = { borrow: { loanNumber?: bigint } } | { ripped: true };

export type Seen = {
  loan: Pick<OpenLoan, "state" | "loanNumber"> | null | undefined;
  /** The Card is the viewer's and can be borrowed against. Only a rip asks. */
  ours?: boolean;
};

/** The one catch-up rule: does this read lag behind what the screen saw land? */
export function behind(landed: Landed | undefined, seen: Seen): boolean {
  if (!landed) return false;
  if ("ripped" in landed) return !seen.ours;
  if (seen.loan?.state === "drawn") return false;
  const expected = landed.borrow.loanNumber;
  return expected === undefined || !seen.loan || seen.loan.loanNumber === expected;
}
