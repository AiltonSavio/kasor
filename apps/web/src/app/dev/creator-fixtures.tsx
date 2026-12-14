"use client";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";

import { type ReactNode, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { CreatorConnect, MyPages } from "@/components/tokens/Creator";
import { CreatorEntryView, type MintLookup } from "@/components/tokens/CreatorEntryView";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { appearanceRead } from "@/lib/data/appearance";
import { newDataClient } from "@/lib/data/client";
import { pageListKey, type SavedPage } from "@/lib/data/community";
import { PagesKnown } from "@/lib/data/creatorPages";
import type { AppWallet } from "@/lib/wallet/types";

import "@/app/token-pack/preview/preview.css";
import "@/app/token-pack/pages/pages.css";

export const entryPack = {
  code: "pokemon_25",
  category: { label: "Pokémon" },
  price: 25,
  name: "Pokémon Meadow",
};
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const FROG = "FRoG8fUkDbWexEaZ2bSL7r6yUaC2h3o3HzKvQ2kXxQ2k";
const BEN = "6n46Vf9rTn3D5JgqPkQx1sWm8KzH4dLyCuE7bA2Rq5r8";
const SAVED: SavedPage[] = [
  { id: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4", title: "Bonk Pack Room", mint: BONK, live: true },
  { id: "f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3", title: "Moonfrog", mint: FROG, live: false },
];
/** Ben's wallet, connected, over a cache of its own; with `listed`, the pages it already signed for and each token's logo. */
export function Connected({ listed, children }: { listed: boolean; children: ReactNode }) {
  const context = useWallet();
  const [client] = useState(() => {
    const cache = newDataClient();
    cache.setQueryData(pageListKey(BEN), { pages: [] });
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
        <PagesKnown.Provider value={listed}>{children}</PagesKnown.Provider>
      </WalletContext.Provider>
    </QueryClientProvider>
  );
}

const holdings = [
  {
    mint: FROG,
    name: "Moonfrog",
    symbol: "frog",
    valueUsd: 16,
    value: "$16.00",
    image: "/dev/token-logos/square.png",
  },
  {
    mint: BONK,
    name: "Bonk",
    symbol: "bonk",
    valueUsd: 128,
    value: "$128.00",
    image: "/dev/token-logos/round.png",
  },
];
export function EntryFixture({ name }: { name: string }) {
  const [text, setText] = useState("");
  const token = holdings.find((t) => t.mint === text);
  const lookup: MintLookup = token ? { state: "found", mint: text, token } : { state: "none" };
  if (name === "creator-no-wallet") return <CreatorConnect />;
  return (
    <Connected listed={false}>
      <main className="token-studio">
        <SiteHeader />
        <CreatorEntryView
          ready
          pack={entryPack}
          text={text}
          onText={setText}
          lookup={lookup}
          tokens={name === "creator-tokens" ? holdings : []}
          status={name === "creator-loading" ? "loading" : name === "creator-failed" ? "failed" : "ready"}
          access={token ? (text === BONK ? "You can publish" : "Preview only") : undefined}
          invalid={false}
          onPreview={() => {}}
        />
      </main>
    </Connected>
  );
}
export function PagesFixture({ empty }: { empty: boolean }) {
  return (
    <Connected listed={!empty}>
      <main className="token-studio">
        <SiteHeader />
        <MyPages fixture open={() => {}} />
      </main>
    </Connected>
  );
}
