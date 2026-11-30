"use client";

import { useState } from "react";
import type { AppWallet } from "@/lib/wallet/types";
import { ActionWait } from "./ActionWait";
import { Collect } from "./Collect";
import { collectRun } from "./collectRun";
import { useActionRun } from "./useActionRun";

/** Your Cards collects shares from any number of Cards in one transaction. */
export function WalletCollect({
  wallet,
  balance,
  refresh,
}: {
  wallet: AppWallet;
  balance: bigint;
  refresh: () => Promise<void>;
}) {
  const action = useActionRun();
  const [receipt, setReceipt] = useState<{ signature: string; amount?: bigint }>();
  const [refreshing, setRefreshing] = useState(false);
  const refreshBalance = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };
  const collect = () => {
    if (action.wait || refreshing) return;
    const run = collectRun(
      wallet,
      balance,
      (result) => {
        setReceipt(result);
        void refreshBalance();
      },
      (signature) => setReceipt({ signature }),
    );
    void action.begin({ ...run, back: refreshBalance });
  };
  return (
    <>
      <ActionWait action={action} card={null} />
      <Collect
        amount={refreshing ? 0n : balance}
        busy={!!action.wait}
        onCollect={collect}
        collected={receipt}
      />
    </>
  );
}
