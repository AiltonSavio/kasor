"use client";

import { useEffect, useState } from "react";
import { type LoanRef, loanKey } from "@/lib/loanRef";
import {
  type LoanReceiptKind,
  loadLoanReceipt,
  loadReceipt,
  type Receipt,
  type ReceiptKind,
} from "@/lib/receipts";

/** The signature this browser kept for a Card's transaction of this kind, read after the page mounts; undefined when there is none. */
export function useReceipt(card: string | undefined, kind: ReceiptKind): Receipt | undefined {
  const [receipt, setReceipt] = useState<Receipt>();
  useEffect(() => {
    setReceipt(card ? loadReceipt(card, kind) : undefined);
  }, [card, kind]);
  return receipt;
}

/**
 * The signature this browser kept for one Loan's transaction of this kind. Read again when `version` changes (a lost borrow and
 * bet that settled on this screen) and when another tab saves it.
 */
export function useLoanReceipt(
  ref: LoanRef | undefined,
  kind: LoanReceiptKind,
  version?: string,
): Receipt | undefined {
  const [receipt, setReceipt] = useState<Receipt>();
  const card = ref?.card;
  const loanNumber = ref?.loanNumber;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` only says when to read again
  useEffect(() => {
    if (card === undefined || loanNumber === undefined) return setReceipt(undefined);
    const read = () => setReceipt(loadLoanReceipt({ card, loanNumber }, kind));
    read();
    const key = loanKey(`tx-${kind}`, { card, loanNumber });
    const follow = (e: StorageEvent) => {
      if (e.key === key) read();
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, [card, loanNumber, kind, version]);
  return receipt;
}
