"use client";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { TokensPage } from "@/components/tokens/TokenScreens";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { newDataClient } from "@/lib/data/client";
import { claimedTokensRead } from "@/lib/data/tokenPacks";
import type { AppWallet } from "@/lib/wallet/types";
import { FIXTURE_HOLDER, FIXTURE_PUBLISHED } from "./my-tokens-answers";

export const MY_TOKENS_FIXTURES = [
  "my-tokens",
  "my-tokens-empty",
  "my-tokens-unsigned",
  "my-tokens-failed",
] as const;
type MyTokensFixtureName = (typeof MY_TOKENS_FIXTURES)[number];
export const isMyTokensFixture = (name: string): name is MyTokensFixtureName =>
  (MY_TOKENS_FIXTURES as readonly string[]).includes(name);

const PUBLISHED = [
  {
    mint: FIXTURE_PUBLISHED,
    name: "Bonk",
    symbol: "BONK",
    claimed: true,
    packs: 2,
    recentPacks: 2,
    volume: "50000000",
  },
];

/** The Tokens page with My tokens chosen, for a fixture wallet; the screen's fixture answers its wallet read. */
export function MyTokensFixture({ name }: { name: MyTokensFixtureName }) {
  const context = useWallet();
  const [client] = useState(() => {
    const cache = newDataClient();
    cache.setQueryData(claimedTokensRead().queryKey, PUBLISHED);
    return cache;
  });
  const wallet: AppWallet = {
    name: "Fixture wallet",
    address: address(FIXTURE_HOLDER),
    signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
  };
  return (
    <QueryClientProvider client={client}>
      <WalletContext.Provider
        value={{ ...context, wallet: name === "my-tokens-unsigned" ? undefined : wallet, restoring: false }}
      >
        <TokensPage order="mine" page={1} onOrder={() => undefined} />
      </WalletContext.Provider>
    </QueryClientProvider>
  );
}
