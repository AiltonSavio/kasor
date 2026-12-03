"use client";

import { formatUsdc } from "@/lib/money";
import { type Pack, packBorrowUpTo } from "@/lib/packs";
import { useLoanLimits } from "@/lib/useLoanLimits";

export function PackBorrow({ pack }: { pack: Pack }) {
  const limits = useLoanLimits();
  return (
    <p className="pack-borrow">
      Borrow up to <span className="pack-borrow-amount">{formatUsdc(packBorrowUpTo(pack, limits))}</span> on a
      common pull
    </p>
  );
}
