export type LoanRef = { card: string; loanNumber: bigint };

export function refOf(loan: { card: string; loanNumber: bigint }): LoanRef {
  return { card: String(loan.card), loanNumber: loan.loanNumber };
}

export const loanKey = (prefix: string, ref: Pick<LoanRef, "card" | "loanNumber">) =>
  `kasor:${prefix}:${ref.card}:${ref.loanNumber}`;

const LAST = (card: string) => `kasor:last-loan:${card}`;

export function rememberLastLoan(ref: LoanRef, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? localStorage).setItem(LAST(ref.card), JSON.stringify({ loanNumber: String(ref.loanNumber) }));
  } catch {}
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
