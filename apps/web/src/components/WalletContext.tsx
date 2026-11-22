"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import type { AppWallet } from "@/lib/wallet/types";

type Ctx = { wallet: AppWallet | undefined; chooseWallet: (wallet: AppWallet | undefined) => void };

const WalletContext = createContext<Ctx>({ wallet: undefined, chooseWallet: () => undefined });

/** The connected wallet, shared by every page so a Loan screen can act for the Player. */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<AppWallet>();

  useEffect(() => {
    // Reconnect the dev wallet after a reload; browser wallets are connected from the Connect wallet button.
    try {
      if (
        process.env.NEXT_PUBLIC_NETWORK !== "mainnet" &&
        localStorage.getItem("card-margin:wallet") === "demo"
      ) {
        import("@/lib/wallet/demo").then(
          (m) => {
            if (m.hasDemoWallet()) void m.openDemoWallet().then(setWallet);
          },
          () => undefined,
        );
      }
      if (DEV_WALLET_ENABLED && localStorage.getItem("card-margin:wallet") === "dev") {
        connectDevWallet().then(
          (w) => w && setWallet(w),
          () => undefined,
        );
      }
    } catch {
      // storage can be blocked
    }
  }, []);

  const chooseWallet = useCallback((w: AppWallet | undefined) => {
    setWallet(w);
    try {
      if (w?.name === "Dev wallet") localStorage.setItem("card-margin:wallet", "dev");
      else if (w?.name === "Demo wallet") localStorage.setItem("card-margin:wallet", "demo");
      else localStorage.removeItem("card-margin:wallet");
    } catch {
      // storage can be blocked
    }
  }, []);

  const value = useMemo(() => ({ wallet, chooseWallet }), [wallet, chooseWallet]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export const useWallet = () => useContext(WalletContext);
