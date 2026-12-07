"use client";

import { lazy, Suspense, useState } from "react";
import type { AppWallet } from "@/lib/wallet/types";

const WalletCollect = lazy(() => import("./WalletCollect").then((m) => ({ default: m.WalletCollect })));

/**
 * The Collect band, with its code loaded only once a share is waiting: most visits have none. Once shown it stays, so
 * the receipt of a Collect is still drawn after the balance drops to nothing.
 */
export function CollectWhenDue(props: { wallet: AppWallet; balance: bigint; refresh: () => Promise<void> }) {
  const [due, setDue] = useState(false);
  if (!due && props.balance > 0n) setDue(true);
  if (!due && props.balance <= 0n) return null;
  return (
    <Suspense fallback={null}>
      <WalletCollect {...props} />
    </Suspense>
  );
}
