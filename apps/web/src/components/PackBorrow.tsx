"use client";

import { useQuery } from "@tanstack/react-query";
import { borrowingAvailableRead, useLoanLimits } from "@/lib/data/limits";
import { formatUsdc } from "@/lib/money";
import { formatOdds, type Pack, packBorrowUpTo } from "@/lib/packs";

export function PackBorrow({ pack }: { pack: Pack }) {
  const available = useQuery(borrowingAvailableRead()).data;
  if (!available) {
    const common = pack.tiers.find((tier) => tier.key === "common");
    return common ? (
      <p className="pack-borrow">
        Common odds <span className="pack-borrow-amount">{formatOdds(common.odds)}</span>
      </p>
    ) : null;
  }
  return <BorrowAmount pack={pack} />;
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
