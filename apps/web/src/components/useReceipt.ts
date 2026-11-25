"use client";

import { useEffect, useState } from "react";
import { loadReceipt, type Receipt, type ReceiptKind } from "@/lib/receipts";

/** The signature this browser kept for a Card's transaction of this kind, read after the page mounts; undefined when there is none. */
export function useReceipt(card: string | undefined, kind: ReceiptKind): Receipt | undefined {
  const [receipt, setReceipt] = useState<Receipt>();
  useEffect(() => {
    setReceipt(card ? loadReceipt(card, kind) : undefined);
  }, [card, kind]);
  return receipt;
}
