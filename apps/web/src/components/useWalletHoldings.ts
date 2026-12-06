"use client";

import { useEffect, useState } from "react";
import type { ClosedSides, HeldPosition, Holding } from "@/lib/pm/holdings";
import { builder } from "@/lib/pm/settings";

export type WalletHoldings = {
  owner: string;
  /** Every side the wallet holds, a Loan's bets included: the Predictions screen's positions. */
  held: HeldPosition[];
  /** The sides no Loan of this browser bought: what a Loan's screen shows beside its own bet. */
  unlinked: Holding[];
  closed: ClosedSides;
  failed?: boolean;
};

/** The wallet's prediction shares on our markets, read again every minute and when the window gets focus. */
export function useWalletHoldings(owner: string | undefined): WalletHoldings | undefined {
  const [result, setResult] = useState<WalletHoldings>();
  useEffect(() => {
    if (!builder || !owner) return;
    const creator = builder;
    const wallet = owner;
    let active = true;
    async function read() {
      try {
        const { readWalletHoldings } = await import("@/lib/pm/walletHoldings");
        const next = await readWalletHoldings(wallet, creator);
        if (active) setResult(next);
      } catch {
        if (active) setResult({ owner: wallet, held: [], unlinked: [], closed: {}, failed: true });
      }
    }
    void read();
    const timer = window.setInterval(read, 60000);
    window.addEventListener("focus", read);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, [owner]);
  return result?.owner === owner ? result : undefined;
}
