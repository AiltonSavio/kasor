"use client";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { notFound } from "next/navigation";
import { type ReactNode, use, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { MyPages, VerifyCreator } from "@/components/tokens/Creator";
import { CreatorEntryView, type MintLookup } from "@/components/tokens/CreatorEntryView";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { appearanceRead } from "@/lib/data/appearance";
import { newDataClient } from "@/lib/data/client";
import { pageListKey, type SavedPage } from "@/lib/data/community";
import type { AppWallet } from "@/lib/wallet/types";

import "@/app/token-pack/preview/preview.css";

/** Ben opens Design your token's page and pastes a mint: each state of what the entry found, before Design page. */
const SOL = "So11111111111111111111111111111111111111112";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const FROG = "FRoG8fUkDbWexEaZ2bSL7r6yUaC2h3o3HzKvQ2kXxQ2k";
const BEN = "6n46Vf9rTn3D5JgqPkQx1sWm8KzH4dLyCuE7bA2Rq5r8";
const SAVED: SavedPage[] = [
  { id: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4", title: "Bonk Pack Room", mint: BONK, live: true },
  { id: "f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3", title: "Moonfrog", mint: FROG, live: false },
];
const FIXTURES: Record<
  string,
  { text: string; lookup: MintLookup; invalid?: boolean; wallet?: "listed" | "unlisted" }
> = {
  empty: { text: "", lookup: { state: "none" } },
  looking: { text: SOL, lookup: { state: "looking", mint: SOL } },
  found: {
    text: SOL,
    lookup: {
      state: "found",
      mint: SOL,
      token: { name: "Wrapped SOL", symbol: "sol", image: "/assets/sol.svg" },
    },
  },
  "found-no-logo": {
    text: BONK,
    lookup: { state: "found", mint: BONK, token: { name: "Bonk", symbol: "bonk" } },
  },
  unknown: { text: BONK, lookup: { state: "unknown", mint: BONK } },
  unavailable: { text: BONK, lookup: { state: "unavailable", mint: BONK } },
  invalid: { text: "bonk", lookup: { state: "none" }, invalid: true },
  wallet: { text: "", lookup: { state: "none" }, wallet: "unlisted" },
  saved: { text: "", lookup: { state: "none" }, wallet: "listed" },
};

/** Ben's wallet, connected, over a cache of its own; with `listed`, the pages it already signed for and each token's logo. */
function Connected({ listed, children }: { listed: boolean; children: ReactNode }) {
  const context = useWallet();
  const [client] = useState(() => {
    const cache = newDataClient();
    if (listed) {
      cache.setQueryData(pageListKey(BEN), { pages: SAVED });
      cache.setQueryData(appearanceRead(BONK).queryKey, {
        name: "Bonk",
        symbol: "bonk",
        image: "/dev/token-logos/round.png",
      });
      cache.setQueryData(appearanceRead(FROG).queryKey, {
        name: "Moonfrog",
        symbol: "frog",
        image: "/dev/token-logos/square.png",
      });
    }
    return cache;
  });
  const wallet: AppWallet = {
    name: "Fixture wallet",
    address: address(BEN),
    signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
  };
  return (
    <QueryClientProvider client={client}>
      <WalletContext.Provider value={{ ...context, wallet, restoring: false }}>
        {children}
      </WalletContext.Provider>
    </QueryClientProvider>
  );
}

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const fixture = FIXTURES[use(params).state];
  if (!fixture) notFound();
  const entry = (
    <main className="token-studio">
      <SiteHeader />
      <CreatorEntryView
        ready
        text={fixture.text}
        onText={() => {}}
        lookup={fixture.lookup}
        invalid={!!fixture.invalid}
        onPreview={() => {}}
        access={<VerifyCreator mint={fixture.lookup.mint} />}
      >
        <MyPages open={() => {}} />
      </CreatorEntryView>
    </main>
  );
  return fixture.wallet ? <Connected listed={fixture.wallet === "listed"}>{entry}</Connected> : entry;
}
