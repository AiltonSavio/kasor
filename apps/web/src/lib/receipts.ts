import { NETWORK } from "./config";
import { isSignature } from "./explorer";
import { type LoanRef, loanKey } from "./loanRef";

export type ReceiptKind = "purchase" | "sale" | "collect";
export type LoanReceiptKind = "borrow" | "repay" | "giveup" | "takeback";
export type Receipt = { signature: string; network: "mainnet" | "devnet" };

const key = (card: string, kind: ReceiptKind) => `kasor:tx:${card}:${kind}`;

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
  } catch {}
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
  } catch {}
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
