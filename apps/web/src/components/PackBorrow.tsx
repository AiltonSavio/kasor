"use client";

import { useQuery } from "@tanstack/react-query";
import { borrowingAvailableRead, useLoanLimits } from "@/lib/data/limits";
import { formatUsdc } from "@/lib/money";
import { type Pack, packBorrowUpTo } from "@/lib/packs";

export function PackBorrow({ pack }: { pack: Pack }) {
  const available = useQuery(borrowingAvailableRead()).data;
  return available ? <BorrowAmount pack={pack} /> : null;
}

function BorrowAmount({ pack }: { pack: Pack }) {
  const limits = useLoanLimits();
  return (
    <p className="pack-borrow">
      Borrow up to <span className="pack-borrow-amount">{formatUsdc(packBorrowUpTo(pack, limits))}</span> on a
      common pull
    </p>
  );
}
