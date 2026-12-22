"use client";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { TokensPage } from "@/components/tokens/TokenScreens";
import type { TokensOrder } from "@/components/tokens/TokensView";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { newDataClient } from "@/lib/data/client";
import { claimedTokensRead } from "@/lib/data/tokenPacks";
import type { ClaimedToken } from "@/lib/tokenPack/claimed";
import type { AppWallet } from "@/lib/wallet/types";
import { FIXTURE_HOLDER, FIXTURE_PUBLISHED } from "./my-tokens-answers";

export const MY_TOKENS_FIXTURES = [
  "my-tokens",
  "my-tokens-empty",
  "my-tokens-unsigned",
  "my-tokens-failed",
  "tokens-list",
  "tokens-loading",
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

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB26";
/** Thirteen tokens, so the list has a second page: name, symbol, logo, price, market cap, Packs in 7 days and ever, $. */
export const LISTED = (
  [
    ["Bonk", "BONK", "leader-bonk", 0.0000189, 1.58e9, 42, 318, 7950],
    ["dogwifhat", "WIF", "leader-wif", 0.612, 6.11e8, 37, 204, 8120],
    ["Pudgy Penguins", "PENGU", "leader-pengu", 0.0241, 1.51e9, 21, 96, 2400],
    ["Popcat", "POPCAT", "leader-popcat", 0.188, 1.84e8, 18, 143, 3575],
    ["cat in a dogs world", "MEW", "leader-cat", 0.00214, 1.9e8, 14, 61, 1525],
    ["Punch", "PUNCH", "blue", 0.0312, 3.12e7, 9, 22, 550],
    ["Jupiter", "JUP", undefined, 0.402, 1.29e9, 6, 48, 1200],
    ["Smile", "SMILE", "orange", 0.00071, 7.1e5, 4, 11, 275],
    ["Raydium", "RAY", undefined, 1.94, 5.2e8, 2, 17, 425],
    ["Pyth Network", "PYTH", undefined, 0.119, 6.84e8, 1, 8, 200],
    ["Render", "RENDER", undefined, 3.42, 1.77e9, 0, 5, 125],
    ["Pot Of Greed", "GREED", undefined, undefined, undefined, 0, 1, 25],
    ["Official Trump", "TRUMP", undefined, 5.1, 1.02e9, 0, 0, 0],
  ] as const
).map(
  ([name, symbol, logo, priceUsd, marketCapUsd, recentPacks, packs, dollars], n): ClaimedToken => ({
    mint: `${MINT}${"123456789ABCD"[n]}`,
    name,
    symbol,
    image: logo && `/dev/token-logos/${logo}.png`,
    fromMetadata: priceUsd === undefined || undefined,
    priceUsd,
    marketCapUsd,
    claimed: true,
    recentPacks,
    packs,
    volume: String(dollars * 1_000_000),
  }),
);

/** The Tokens page: the list or its first load, or My tokens for a fixture wallet; the screen's fixture answers its wallet read. */
export function MyTokensFixture({ name }: { name: MyTokensFixtureName }) {
  const context = useWallet();
  const list = name === "tokens-list" || name === "tokens-loading";
  const [order, setOrder] = useState<TokensOrder>(list ? "hot" : "mine");
  const [client] = useState(() => {
    const cache = newDataClient();
    if (name === "tokens-loading")
      void cache.fetchQuery({ ...claimedTokensRead(), queryFn: () => new Promise<never>(() => undefined) });
    else cache.setQueryData(claimedTokensRead().queryKey, list ? LISTED : PUBLISHED);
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
        <TokensPage order={order} page={1} onOrder={setOrder} />
      </WalletContext.Provider>
    </QueryClientProvider>
  );
}
