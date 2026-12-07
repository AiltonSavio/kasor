"use client";

import { focusManager, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useWallet } from "@/components/WalletContext";
import { newDataClient, walletChanged } from "./client";

/** The page's one data cache. It sits above the wallet, so the wallet's own reads go through it too. */
export function DataProvider({ children }: { children: ReactNode }) {
  const [client] = useState(newDataClient);
  // A Player coming back to the window, not only to the tab, finds stale reads refreshed.
  useEffect(
    () =>
      focusManager.setEventListener((focused) => {
        const back = () => focused();
        window.addEventListener("visibilitychange", back);
        window.addEventListener("focus", back);
        return () => {
          window.removeEventListener("visibilitychange", back);
          window.removeEventListener("focus", back);
        };
      }),
    [],
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/**
 * Turns the wallet's "funds moved" signal (`notifyFunded`, and every transaction this page confirms) into a refresh of
 * every read of that wallet. Mounted once, inside the wallet.
 */
export function RefreshWalletReads() {
  const { wallet, fundedTick } = useWallet();
  const client = useQueryClient();
  const seen = useRef(fundedTick);
  useEffect(() => {
    if (seen.current === fundedTick) return;
    seen.current = fundedTick;
    if (wallet) void walletChanged(client, wallet.address);
  }, [fundedTick, wallet, client]);
  return null;
}
