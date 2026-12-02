"use client";

import { getWallets } from "@wallet-standard/app";
import type { Wallet } from "@wallet-standard/base";
import { useEffect } from "react";

/** The browser fixture has one connect-only wallet, even in headless Chromium. */
export function FixtureWallet() {
  useEffect(() => {
    const account = {
      address: "11111111111111111111111111111111",
      publicKey: new Uint8Array(32),
      chains: ["solana:mainnet"],
      features: [],
    } as const;
    const wallet: Wallet = {
      version: "1.0.0",
      name: "Sample wallet",
      icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiI+PGNpcmNsZSBjeD0iMTYiIGN5PSIxNiIgcj0iMTYiIGZpbGw9IiM3YzZjZjAiLz48cGF0aCBkPSJNOSAxM2gxNHY4SDl6IiBmaWxsPSIjZmZmIi8+PC9zdmc+",
      chains: account.chains,
      accounts: [account],
      features: { "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account] }) } },
    };
    return getWallets().register(wallet);
  }, []);
  return null;
}
