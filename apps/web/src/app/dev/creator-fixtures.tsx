"use client";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { MyPages } from "@/components/tokens/Creator";
import { CreatorEntryView, DisconnectedEntry, type MintLookup } from "@/components/tokens/CreatorEntryView";
import { SquadsDelegation } from "@/components/tokens/SquadsDelegation";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { shortAddress } from "@/lib/accountMenu";
import { appearanceRead } from "@/lib/data/appearance";
import { newDataClient } from "@/lib/data/client";
import { pageListKey, publishedListKey, type SavedPage } from "@/lib/data/community";
import { PagesKnown } from "@/lib/data/creatorPages";
import { packListRead } from "@/lib/data/packs";
import { logoAccentRead } from "@/lib/data/tokenPacks";
import { usdcRead } from "@/lib/data/wallet";
import type { Pack } from "@/lib/packs";
import { pageAccent } from "@/lib/tokenAccent";
import { NO_ROUTE } from "@/lib/tokenSwap";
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
/** The wallet `Connected` connects. */
export const BEN = "9xBen222222222222222222222222222222222222222";
const SAVED: SavedPage[] = [
  {
    id: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4",
    title: "Old title",
    mint: BONK,
    live: true,
    stats: { visits: 128, buyers: 9, packs: 14, volume: "350000000", earned: "3500000" },
  },
  { id: "f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3", title: "Moonfrog", mint: FROG, live: false },
];
/**
 * Ben's wallet, connected, over a cache of its own; with `listed`, the pages it already signed for and each token's
 * logo. `unsigned` is the arrival, before it signed for its drafts; `declined` is after it refused to. `usdc` is the
 * wallet's USDC balance in base units, as already read: a screen that keeps it holds the chain's own read back.
 */
export function Connected({
  listed,
  children,
  one = false,
  declined = false,
  unsigned = false,
  unpayable = false,
  usdc,
}: {
  listed: boolean;
  children: ReactNode;
  one?: boolean;
  declined?: boolean;
  unsigned?: boolean;
  /** Bonk's published page has had no swap route for its $50 Pack since December 18, 19:07 UTC. */
  unpayable?: boolean;
  usdc?: bigint;
}) {
  const context = useWallet();
  const [client] = useState(() => {
    const cache = newDataClient();
    if (usdc !== undefined) cache.setQueryData(usdcRead(BEN).queryKey, usdc);
    if (!declined && !unsigned) cache.setQueryData(pageListKey(BEN), { pages: [] });
    else cache.setQueryData(publishedListKey(BEN), { pages: [] });
    if (listed) {
      cache.setQueryData(packListRead().queryKey, home.packs as Pack[]);
      const pages = SAVED.slice(0, one || declined || unsigned ? 1 : 2).map((row) => ({
        ...row,
        owned: {
          id: row.id,
          revision: 1,
          live: row.live,
          draft: {
            ...studioDesign.draft,
            mint: row.mint,
            title: "",
            // Bonk's card shows the $50 Pack, the gold nearest its orange logo.
            packs: row.live ? ["pokemon_25", "pokemon_50", "pokemon_100"] : ["pokemon_25"],
          },
        },
      }));
      cache.setQueryData(publishedListKey(BEN), {
        pages: pages
          .filter((p) => p.live)
          .map(({ owned, ...row }) => ({
            ...row,
            published: owned,
            ...(unpayable && {
              unpayable: { since: Date.UTC(2026, 11, 18, 19, 7), price: 50, reason: NO_ROUTE },
            }),
          })),
      });
      if (declined) {
        cache
          .getQueryCache()
          .build(cache, { queryKey: pageListKey(BEN) })
          .setState({ status: "error", error: new Error("Declined") });
      } else if (!unsigned) cache.setQueryData(pageListKey(BEN), { pages });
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
      for (const [logo, color] of [
        ["round", "#f7931a"],
        ["square", "#3fae5a"],
      ])
        cache.setQueryData(logoAccentRead(`/dev/token-logos/${logo}.png`).queryKey, {
          ...pageAccent(color as string),
          fromLogo: true,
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
const SQUADS_VAULT = "GziA3ZgkmnUcK9vuscnDpzLTcpHTSnmyQ6JwPKP5oSkR";
const SQUADS_DELEGATE = "5V3qpSuw3XmjuZzy2qP54nBeTo8osceL7ki9QuSyPAFN";
export function EntryFixture({ name }: { name: string }) {
  const squads = name === "creator-squads";
  const denied = name === "creator-denied" || squads;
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
      <main className="page token-studio">
        <SiteHeader />
        <CreatorEntryView
          ready
          pack={entryPack}
          text={text}
          onText={setText}
          lookup={lookup}
          tokens={name === "creator-tokens" ? holdings : []}
          status={name === "creator-loading" ? "loading" : name === "creator-failed" ? "failed" : "ready"}
          access={
            token
              ? squads
                ? `This token's update authority ${shortAddress(SQUADS_VAULT)} is a program address. If it is a Squads v4 multisig vault, the multisig names who manages this page with one memo.`
                : denied
                  ? "This wallet doesn't own this token."
                  : "You can publish"
              : undefined
          }
          after={
            squads && token ? (
              <SquadsDelegation
                mint={text}
                wallet={SQUADS_DELEGATE}
                vault={SQUADS_VAULT}
                onClaim={async () => undefined}
              />
            ) : undefined
          }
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
  unsigned,
  unpayable,
  drafts,
}: {
  empty: boolean;
  one?: boolean;
  declined?: boolean;
  unsigned?: boolean;
  unpayable?: boolean;
  /** Open on the Drafts tab. */
  drafts?: boolean;
}) {
  return (
    <Connected listed={!empty} one={one} declined={declined} unsigned={unsigned} unpayable={unpayable}>
      <main className="page token-studio">
        <SiteHeader />
        <MyPages fixture startOn={drafts || declined ? "drafts" : undefined} open={() => {}} />
      </main>
    </Connected>
  );
}
