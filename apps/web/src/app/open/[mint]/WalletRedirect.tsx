"use client";

import { getWallets } from "@wallet-standard/app";
import { useEffect } from "react";
import { walletDestination } from "@/lib/walletLink";

export function WalletRedirect({ path }: { path: string }) {
  useEffect(() => {
    const wallets = getWallets();
    function check() {
      const destination = walletDestination(navigator.userAgent, {
        phantom: Reflect.get(window, "phantom"),
        solflare: Reflect.get(window, "solflare"),
        standard: wallets.get(),
      });
      if (destination === "token") window.location.replace(path);
    }
    check();
    return wallets.on("register", check);
  }, [path]);
  return null;
}
