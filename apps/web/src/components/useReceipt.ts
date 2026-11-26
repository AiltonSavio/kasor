"use client";

import { useEffect, useState } from "react";
import type { LoanRef } from "@/lib/loanRef";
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

/** The signature this browser kept for one Loan's transaction of this kind. */
export function useLoanReceipt(ref: LoanRef | undefined, kind: LoanReceiptKind): Receipt | undefined {
  const [receipt, setReceipt] = useState<Receipt>();
  const card = ref?.card;
  const loanNumber = ref?.loanNumber;
  useEffect(() => {
    setReceipt(
      card !== undefined && loanNumber !== undefined
        ? loadLoanReceipt({ card, loanNumber }, kind)
        : undefined,
    );
  }, [card, loanNumber, kind]);
  return receipt;
}
