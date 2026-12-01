import type { LoanRef } from "../loanRef";
import type { PmPick } from "./market";
import type { Position } from "./position";

type Bought = { placed: true; signature: string } | { placed: false; maybe: boolean };

/** The Loan a bet was offered for has closed or changed, or the bet was bought meanwhile: nothing was signed. */
export class LoanChanged extends Error {
  constructor() {
    super("This Loan has closed or changed since the bet was offered. Nothing was signed.");
    this.name = "LoanChanged";
  }
}

/**
 * The swap for a bet that was not placed, bought only for the Loan it belongs to. Right before the wallet is asked, the Loan is
 * read again (drawn, the same number, the same Player) and so is the kept bet (still to buy, not pending in another tab);
 * anything else throws `LoanChanged` and nothing is signed.
 */
export function guardedBuy(
  ref: LoanRef,
  owner: string,
  deps: {
    readLoan: () => Promise<{ state: string; loanNumber: bigint; player: string } | null | undefined>;
    kept: () => Position | null;
    buy: (pick: PmPick) => Promise<Bought>;
  },
): (pick: PmPick) => Promise<Bought> {
  return async (pick) => {
    const loan = await deps.readLoan();
    const kept = deps.kept();
    if (!loanStillOpen(loan, ref) || loan?.player !== owner || !kept?.unplaced || kept.pending)
      throw new LoanChanged();
    return deps.buy(pick);
  };
}

/** Whether `ref`'s Loan is still open: that Loan number drawn. Its winnings are then taken with the Repay, on the Card's screen. */
export function loanStillOpen(
  loan: { state: string; loanNumber: bigint } | null | undefined,
  ref: LoanRef,
): boolean {
  return loan?.state === "drawn" && loan.loanNumber === ref.loanNumber;
}
