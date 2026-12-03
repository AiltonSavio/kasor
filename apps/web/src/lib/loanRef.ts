/**
 * Which Loan a remembered trade, bet or receipt belongs to. A Card can back one Loan after another (repay, then borrow again), and
 * its Loan account sits at the same address each time, so the Card alone cannot tell them apart: the Loan number can.
 */
export type LoanRef = { card: string; loanNumber: bigint };

/** A Loan's reference from its account. */
export function refOf(loan: { card: string; loanNumber: bigint }): LoanRef {
  return { card: String(loan.card), loanNumber: loan.loanNumber };
}

/** The storage key of one thing remembered for one Loan. */
export const loanKey = (prefix: string, ref: Pick<LoanRef, "card" | "loanNumber">) =>
  `kasor:${prefix}:${ref.card}:${ref.loanNumber}`;

const LAST = (card: string) => `kasor:last-loan:${card}`;

/** Remembers the latest Loan of a Card, for its screen once the Loan has closed and its account is gone. */
export function rememberLastLoan(ref: LoanRef, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? localStorage).setItem(LAST(ref.card), JSON.stringify({ loanNumber: String(ref.loanNumber) }));
  } catch {
    // storage can be blocked
  }
}

export function lastLoan(card: string, storage?: Pick<Storage, "getItem">): LoanRef | undefined {
  try {
    const raw = (storage ?? localStorage).getItem(LAST(card));
    if (!raw) return undefined;
    const r = JSON.parse(raw) as { loanNumber?: string };
    if (r.loanNumber === undefined) return undefined;
    return { card, loanNumber: BigInt(r.loanNumber) };
  } catch {
    return undefined;
  }
}
