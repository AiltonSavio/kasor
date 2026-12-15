"use client";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { MyPages } from "@/components/tokens/Creator";
import { CreatorEntryView, DisconnectedEntry, type MintLookup } from "@/components/tokens/CreatorEntryView";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { appearanceRead } from "@/lib/data/appearance";
import { newDataClient } from "@/lib/data/client";
import { pageListKey, publishedListKey, type SavedPage } from "@/lib/data/community";
import { PagesKnown } from "@/lib/data/creatorPages";
import { packListRead } from "@/lib/data/packs";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import type { Pack } from "@/lib/packs";
import type { AppWallet } from "@/lib/wallet/types";
import home from "../../../test/fixtures/home/packs.json";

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
  {
    id: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4",
    title: "Old title",
    mint: BONK,
    live: true,
    stats: { visits: 128, buyers: 9, packs: 14, volume: "350000000" },
  },
  { id: "f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3", title: "Moonfrog", mint: FROG, live: false },
];
/** Ben's wallet, connected, over a cache of its own; with `listed`, the pages it already signed for and each token's logo. */
export function Connected({
  listed,
  children,
  one = false,
  catalogue = false,
  declined = false,
}: {
  listed: boolean;
  children: ReactNode;
  one?: boolean;
  catalogue?: boolean;
  declined?: boolean;
}) {
  const context = useWallet();
  const [client] = useState(() => {
    const cache = newDataClient();
    if (!declined) cache.setQueryData(pageListKey(BEN), { pages: [] });
    if (catalogue)
      cache.setQueryData(tokenPacksRead(BONK).queryKey, {
        checkedAt: Date.now(),
        swapsLive: false,
        attribution: ATTRIBUTION,
        token: { mint: BONK, name: "Bonk", symbol: "BONK", network: "devnet", decimals: 5 },
        packs: home.packs.map((p, i) => ({
          code: p.code,
          name: p.name,
          price: p.price,
          franchise: p.category,
          eligibility:
            i % 3
              ? {
                  state: "unavailable" as const,
                  reason: "Some sale sizes still need a quote. Check again in a moment.",
                }
              : { state: "available" as const, reason: "" },
        })),
      });
    if (listed) {
      cache.setQueryData(packListRead().queryKey, home.packs as Pack[]);
      const pages = SAVED.slice(0, one || declined ? 1 : 2).map((row) => ({
        ...row,
        owned: {
          id: row.id,
          revision: 1,
          live: row.live,
          draft: {
            ...studioDesign.draft,
            mint: row.mint,
            title: "",
            packs: [row.live ? "pokemon_50" : "pokemon_25"],
          },
        },
      }));
      cache.setQueryData(publishedListKey(BEN), {
        pages: pages.filter((p) => p.live).map(({ owned, ...row }) => ({ ...row, published: owned })),
      });
      if (declined) {
        cache
          .getQueryCache()
          .build(cache, { queryKey: pageListKey(BEN) })
          .setState({ status: "error", error: new Error("Declined") });
      } else cache.setQueryData(pageListKey(BEN), { pages });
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

export const studioDesign = {
  id: "legacy",
  revision: 1,
  live: false,
  draft: {
    mint: BONK,
    title: "Old title",
    intro: "Old intro",
    color: "#ef8827",
    ground: "#222222",
    social: "https://bonkcoin.com https://x.com/bonk_inu https://t.me/bonk_inu",
    packs: ["pokemon_25"],
    logo: "",
    background: "",
    wrapper: "",
    layout: "Gallery" as const,
    finish: "Poster" as const,
    prefer: BONK,
    actions: { split: true, borrow: true, ripAgain: true },
  },
};
const holdings = [
  {
    mint: BONK,
    name: "Bonk",
    symbol: "bonk",
    valueUsd: 128,
    value: "$128.00",
    image: "/dev/token-logos/round.png",
  },
  {
    mint: FROG,
    name: "Moonfrog",
    symbol: "frog",
    valueUsd: 16,
    value: "$16.00",
    image: "/dev/token-logos/square.png",
  },
  {
    mint: "So11111111111111111111111111111111111111112",
    name: "Solana",
    symbol: "sol",
    image: "/assets/sol.svg",
    valueUsd: 44,
    value: "$44.00",
  },
];
export function EntryFixture({ name }: { name: string }) {
  const denied = name === "creator-denied";
  const [text, setText] = useState(denied ? FROG : "");
  const token = holdings.find((t) => t.mint === text);
  const lookup: MintLookup = token ? { state: "found", mint: text, token } : { state: "none" };
  const context = useWallet();
  if (name === "creator-no-wallet")
    return (
      <WalletContext.Provider value={{ ...context, wallet: undefined, restoring: false }}>
        <DisconnectedEntry />
      </WalletContext.Provider>
    );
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
          access={token ? (denied ? "This wallet doesn't own this token." : "You can publish") : undefined}
          invalid={false}
          onPreview={() => {}}
        />
      </main>
    </Connected>
  );
}
export function PagesFixture({
  empty,
  one,
  declined,
}: {
  empty: boolean;
  one?: boolean;
  declined?: boolean;
}) {
  return (
    <Connected listed={!empty} one={one} declined={declined}>
      <main className="token-studio">
        <SiteHeader />
        <MyPages fixture open={() => {}} />
      </main>
    </Connected>
  );
}
