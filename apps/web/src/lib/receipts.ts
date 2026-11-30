import { NETWORK } from "./config";
import { isSignature } from "./explorer";
import { type LoanRef, loanKey } from "./loanRef";

/** The transactions behind a Card's screens that this app sent and confirmed: once per Card (or wallet), or once per Loan. */
export type ReceiptKind = "purchase" | "sale" | "collect";
export type LoanReceiptKind = "borrow" | "repay" | "giveup" | "takeback";
export type Receipt = { signature: string; network: "mainnet" | "devnet" };

const key = (card: string, kind: ReceiptKind) => `card-margin:tx:${card}:${kind}`;

/** Remembers a confirmed transaction's signature in this browser, for the screen that shows its result. A stand-in has none and saves nothing. */
export function saveReceipt(
  card: string,
  kind: ReceiptKind,
  signature: string | undefined,
  network: Receipt["network"] = NETWORK === "mainnet" ? "mainnet" : "devnet",
  storage?: Pick<Storage, "setItem">,
): void {
  if (!isSignature(signature)) return;
  try {
    (storage ?? localStorage).setItem(key(card, kind), JSON.stringify({ signature, network }));
  } catch {
    // storage can be blocked: the screen then shows no link
  }
}

export function loadReceipt(
  card: string,
  kind: ReceiptKind,
  storage?: Pick<Storage, "getItem">,
): Receipt | undefined {
  try {
    const raw = (storage ?? localStorage).getItem(key(card, kind));
    if (!raw) return undefined;
    const r = JSON.parse(raw) as Partial<Receipt>;
    if (!isSignature(r.signature) || (r.network !== "mainnet" && r.network !== "devnet")) return undefined;
    return { signature: r.signature, network: r.network };
  } catch {
    return undefined;
  }
}

/** A Loan's own transactions are remembered per Loan: a Card can back several Loans, one after another. */
export function saveLoanReceipt(
  ref: LoanRef,
  kind: LoanReceiptKind,
  signature: string | undefined,
  network: Receipt["network"] = NETWORK === "mainnet" ? "mainnet" : "devnet",
  storage?: Pick<Storage, "setItem">,
): void {
  if (!isSignature(signature)) return;
  try {
    (storage ?? localStorage).setItem(loanKey(`tx-${kind}`, ref), JSON.stringify({ signature, network }));
  } catch {
    // storage can be blocked: the screen then shows no link
  }
}

export function loadLoanReceipt(
  ref: LoanRef,
  kind: LoanReceiptKind,
  storage?: Pick<Storage, "getItem">,
): Receipt | undefined {
  try {
    const raw = (storage ?? localStorage).getItem(loanKey(`tx-${kind}`, ref));
    if (!raw) return undefined;
    const r = JSON.parse(raw) as Partial<Receipt>;
    if (!isSignature(r.signature) || (r.network !== "mainnet" && r.network !== "devnet")) return undefined;
    return { signature: r.signature, network: r.network };
  } catch {
    return undefined;
  }
}
