"use client";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { TokensPage } from "@/components/tokens/TokenScreens";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { newDataClient } from "@/lib/data/client";
import { claimedTokensRead } from "@/lib/data/tokenPacks";
import type { HeldToken, HeldTokens } from "@/lib/tokenPack/held";
import type { AppWallet } from "@/lib/wallet/types";

export const MY_TOKENS_FIXTURES = [
  "my-tokens",
  "my-tokens-empty",
  "my-tokens-unsigned",
  "my-tokens-reading",
  "my-tokens-failed",
] as const;
type Name = (typeof MY_TOKENS_FIXTURES)[number];
export const isMyTokensFixture = (name: string): name is Name =>
  (MY_TOKENS_FIXTURES as readonly string[]).includes(name);

const ANA = "9xAna222222222222222222222222222222222222222";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const held = (
  mint: string,
  name: string,
  symbol: string,
  image: string | undefined,
  valueUsd?: number,
): HeldToken => ({
  chain: "Solana",
  mint,
  name,
  symbol,
  ...(image ? { image } : {}),
  liquidityUsd: 0,
  listed: valueUsd !== undefined,
  ...(valueUsd === undefined
    ? { supported: false, reason: "No price on CoinGecko, so no Packs open on it yet." }
    : {
        supported: true,
        valueUsd,
        value: valueUsd.toLocaleString("en-US", { style: "currency", currency: "USD" }),
      }),
});
// Ana holds four tokens: Bonk's page is published, so it leads though she holds more dogwifhat; MoonCat has no price.
const HELD: HeldToken[] = [
  held(
    "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    "dogwifhat",
    "$WIF",
    "/dev/token-logos/square.png",
    1240.15,
  ),
  held(BONK, "Bonk", "BONK", "/dev/token-logos/round.png", 412.6),
  held("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "Jupiter", "JUP", undefined, 86.2),
  held("6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8", "MoonCat", "MCAT", undefined),
];
const PUBLISHED = [
  { mint: BONK, name: "Bonk", symbol: "BONK", claimed: true, packs: 2, recentPacks: 2, volume: "50000000" },
];

/** What the server answers this fixture's wallet read: its tokens, a refusal, or nothing yet. */
function answerOf(name: Name): Promise<Response> {
  if (name === "my-tokens-reading") return new Promise(() => undefined);
  if (name === "my-tokens-failed") return Promise.resolve(Response.json({ error: "down" }, { status: 502 }));
  const report: HeldTokens = {
    wallet: ANA,
    tokens: name === "my-tokens" ? HELD : [],
    notRead: name === "my-tokens" ? 7 : 0,
    attribution: ATTRIBUTION,
  };
  return Promise.resolve(Response.json(report));
}

/** The Tokens page with My tokens chosen, for a fixture wallet whose read the fixture answers in the server's place. */
export function MyTokensFixture({ name }: { name: Name }) {
  const context = useWallet();
  const [client] = useState(() => {
    const cache = newDataClient();
    cache.setQueryData(claimedTokensRead().queryKey, PUBLISHED);
    const ask = window.fetch.bind(window);
    window.fetch = (input, init) =>
      String(input).startsWith("/api/tokens/verdicts") ? answerOf(name) : ask(input, init);
    return cache;
  });
  const wallet: AppWallet = {
    name: "Fixture wallet",
    address: address(ANA),
    signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
  };
  return (
    <QueryClientProvider client={client}>
      <WalletContext.Provider
        value={{ ...context, wallet: name === "my-tokens-unsigned" ? undefined : wallet, restoring: false }}
      >
        <TokensPage shown="mine" sort="hot" page={1} onShow={() => undefined} onSort={() => undefined} />
      </WalletContext.Provider>
    </QueryClientProvider>
  );
}
