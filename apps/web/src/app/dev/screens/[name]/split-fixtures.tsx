"use client";

import { address } from "@solana/kit";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { SplitPackFrame, SplitPackView } from "@/components/SplitPackScreen";
import { SplitResult, SplitRunning } from "@/components/SplitPage";
import type { SplitPayFixture } from "@/components/SplitPanel";
import { TokenPaySheet } from "@/components/TokenPaySheet";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { SPEC_LIMITS } from "@/lib/borrow";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { viewerToken } from "@/lib/packSplit/seatToken";
import type { QuestionPrices } from "@/lib/packSplit/types";
import { splitScreen } from "@/lib/packSplit/view";
import { categoryOf, type Pack, packName } from "@/lib/packs";
import { BEN, gradeSplit, ME, NOW } from "../../../../../test/fixtures/pack-split";
import { SEAT_STATES } from "../../../../../test/fixtures/token-pay";

/** The token sheet over a member's seat in a filling split (Scarce, $6.36): which state, and whether this network can pay (devnet can't). */
const TOKEN_SEAT = {
  "split-token-list": { state: "list", payable: true },
  "split-token-can-pay": { state: "quote", payable: true },
  "split-token-thin": { state: "thin", payable: true },
  "split-token-cant-pay": { state: "none", payable: true },
  "split-token-mainnet-only": { state: "quote", payable: false },
} as const;

const SPLIT_FIXTURES = [
  "split-choose",
  "split-token-list",
  "split-token-can-pay",
  "split-token-thin",
  "split-token-cant-pay",
  "split-token-mainnet-only",
  "split-token-take",
  "split-filling",
  "split-tokens-choose",
  "split-tokens-filling",
  "split-together",
  "split-won",
] as const;
type SplitFixtureName = (typeof SPLIT_FIXTURES)[number];

export function isSplitFixture(name: string): name is SplitFixtureName {
  return SPLIT_FIXTURES.some((fixture) => fixture === name);
}

const CARD = "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V";

const PACK: Pack = {
  code: "pokemon_25",
  name: packName({ code: "pokemon_25", category: categoryOf("pokemon_25"), price: 25 }),
  category: categoryOf("pokemon_25"),
  price: 25,
  buybackPct: 85,
  isPublic: true,
  tiers: [
    { key: "common", odds: 0.8, from: 13, to: 30 },
    { key: "uncommon", odds: 0.15, from: 30, to: 60 },
    { key: "rare", odds: 0.04, from: 60, to: 150 },
    { key: "epic", odds: 0.01, from: 150, to: 500 },
  ],
} as Pack;

/** As offered on a Pokémon pack: How rare is it? (the research's pokemon_25 cuts: 75, 750 and 5,000 copies), then its own three. */
const QUESTIONS: QuestionPrices[] = [
  {
    id: "rarity",
    title: "How rare is it?",
    answers: [
      { label: "Common: 5,000+ copies", price: "5580000", odds: 22 },
      { label: "Uncommon: 750 to 4,999 copies", price: "6730000", odds: 26 },
      { label: "Scarce: 75 to 749 copies", price: "6360000", odds: 27 },
      { label: "Rare: under 75 copies or no count", price: "6330000", odds: 25 },
    ],
  },
  {
    id: "types",
    title: "Single or dual type?",
    answers: [
      { label: "Single type", price: "12900000", odds: 52 },
      { label: "Dual type", price: "12100000", odds: 48 },
    ],
  },
  {
    id: "region",
    title: "Which region?",
    answers: [
      { label: "Kanto: Gen 1", price: "10470000", odds: 37 },
      { label: "Johto to Sinnoh: Gen 2 to 4, and Trainers", price: "8390000", odds: 32 },
      { label: "Unova to Paldea: Gen 5 to 9", price: "6140000", odds: 31 },
    ],
  },
  {
    id: "family",
    title: "Which type family?",
    answers: [
      { label: "Fire and Fighting: Fire, Fighting, Ground, Rock, Steel", price: "5620000", odds: 22 },
      { label: "Water and Sky: Water, Ice, Flying, Electric", price: "6310000", odds: 26 },
      { label: "Grass and Bug: Grass, Bug, Poison, Normal, and Trainers", price: "6260000", odds: 27 },
      { label: "Mystic: Psychic, Ghost, Dark, Fairy, Dragon", price: "6810000", odds: 25 },
    ],
  },
];

const ignore = () => undefined;

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const onPage = (mint: string) =>
  ({ network: "devnet", mint, page: "", revision: 0, source: "page" }) as const;

/** A Split Ben opened on BONK's page, met by a Player on WIF's: `joined` once that Player holds the other Answer. */
const twoTokens = (joined: boolean) =>
  gradeSplit({
    context: onPage(BONK),
    question: "rarity",
    title: "How rare is it?",
    answers: QUESTIONS[0].answers.slice(0, 4).map(({ label, price }, i) => ({
      label,
      price,
      refunded: false,
      ...(i === 0 ? { holder: BEN } : {}),
      ...(i === 3 && joined ? { holder: ME, token: WIF } : {}),
    })),
  });

/** Gives the screen the two tokens' names and logos, which a server without CoinGecko cannot. */
function TwoTokens({ joined }: { joined: boolean }) {
  const cache = useQueryClient();
  useState(() => {
    for (const [mint, symbol, logo] of [
      [BONK, "Bonk", "leader-bonk"],
      [WIF, "WIF", "wif"],
    ])
      cache.setQueryData(mintIdentityRead(mint).queryKey, {
        network: "mainnet",
        mint,
        symbol,
        name: symbol,
        image: `/dev/token-logos/${logo}.png`,
        decimals: 6,
      });
  });
  const split = twoTokens(joined);
  if (!joined)
    return (
      <SplitPackFrame code={PACK.code}>
        <SplitPackView
          context={onPage(WIF)}
          pack={PACK}
          questions={QUESTIONS}
          filling={[split]}
          now={NOW}
          payFixture={{ ...PAY_WALLET, balance: 100_000_000n }}
        />
      </SplitPackFrame>
    );
  return (
    <SplitRunning
      back="/"
      token={viewerToken(split, ME)}
      screen={splitScreen(split, ME, NOW)}
      pack={PACK}
      error={undefined}
      copied={false}
      taking={undefined}
      hasWallet
      onTake={ignore}
      onInvite={ignore}
      onConnect={ignore}
    />
  );
}

/** A wallet short of the seat's price, and two Cards that can borrow it. */
const PAY: SplitPayFixture = {
  balance: 4_200_000n,
  limits: SPEC_LIMITS,
  held: [
    {
      packType: PACK.code,
      buyback: 35_700_000n,
      buybackEndsAt: new Date((NOW + 70 * 3600) * 1000),
      card: {
        address: CARD,
        name: "2019 #33 Pikachu & Zekrom GX PSA 9 Sun & Moon Team Up",
        imageUrl: "/slab-glimmer-otter.webp",
        insuredValue: 42,
        rarity: "Rare",
      },
    },
    {
      packType: PACK.code,
      buyback: 19_900_000n,
      buybackEndsAt: new Date((NOW + 70 * 3600) * 1000),
      card: {
        address: "FixtureGoldeen1111111111111111111111111111",
        name: "2000 #30 Misty's Goldeen PSA 9 Gym Heroes",
        imageUrl: "/slab-glimmer-otter.webp",
        insuredValue: 23,
        rarity: "Common",
      },
    },
  ],
};

/** The same wallet and Cards with the wallet picked: Pay with another token is offered under the wallet only. */
const PAY_WALLET: SplitPayFixture = { ...PAY, picked: { kind: "wallet" } };

/** Ben's split on How rare is it?, filling with two seats taken: a member joins it. */
const FILLING = gradeSplit({
  address: "kgERWXbLfq6MHcWLd86a5dpmSvM86QhQrQjL2gGPbnD",
  question: "rarity",
  title: "How rare is it?",
  answers: (QUESTIONS[0]?.answers ?? []).map((a, i) => ({
    label: a.label,
    price: a.price,
    refunded: false,
    ...(i < 2 ? { holder: i === 0 ? BEN : "FEyMaoeTEPFw9ouWDqXzQs5BqRzmmJdXRsGpbaqsFTLB" } : {}),
  })),
});

/**
 * The real seat panel joining a filling split, its wallet `?wallet=` (any address: its tokens are read on mainnet) or
 * a fixture one. The wallet signs nothing: it keeps what it was asked to sign on `window.seatToSign`, then declines, so a
 * browser check on a mainnet dev server can take a token seat up to the approval and read the transaction.
 */
function TokenSeatTake() {
  const context = useWallet();
  const asked = useSearchParams().get("wallet");
  const wallet = {
    name: "Fixture wallet",
    address: address(asked ?? ME),
    signTransaction: async (transaction: Uint8Array) => {
      (window as { seatToSign?: string }).seatToSign = btoa(String.fromCharCode(...transaction));
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    },
  };
  return (
    <WalletContext.Provider value={{ ...context, wallet, restoring: false }}>
      <SplitPackFrame code={PACK.code}>
        <SplitPackView
          pack={PACK}
          questions={QUESTIONS}
          filling={[FILLING]}
          now={NOW}
          payFixture={PAY_WALLET}
        />
      </SplitPackFrame>
    </WalletContext.Provider>
  );
}

export function SplitFixture({ name }: { name: SplitFixtureName }) {
  if (name === "split-token-take") return <TokenSeatTake />;
  return <SplitFixtureWithViewer name={name} />;
}

function SplitFixtureWithViewer({ name }: { name: SplitFixtureName }) {
  const context = useWallet();
  const viewer = name === "split-choose" ? undefined : ME;
  const wallet = viewer
    ? {
        name: "Fixture wallet",
        address: address(viewer),
        signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
      }
    : undefined;
  return (
    <WalletContext.Provider value={{ ...context, wallet, restoring: false }}>
      <SplitFixtureView name={name} viewer={viewer} />
    </WalletContext.Provider>
  );
}

function SplitFixtureView({ name, viewer }: { name: SplitFixtureName; viewer?: string }) {
  const rarity = useSearchParams().get("rarity") ?? "Rare";
  if (name in TOKEN_SEAT) {
    const { state, payable } = TOKEN_SEAT[name as keyof typeof TOKEN_SEAT];
    const sheet = SEAT_STATES[state];
    return (
      <SplitPackFrame code={PACK.code}>
        <SplitPackView
          pack={PACK}
          questions={QUESTIONS}
          filling={[FILLING]}
          now={NOW}
          payFixture={PAY_WALLET}
        />
        {sheet ? (
          <TokenPaySheet
            open
            purpose="seat"
            payable={payable}
            state={sheet}
            onPick={() => {}}
            onBack={() => {}}
            onSwap={() => {}}
            onRetry={() => {}}
            onClose={() => {}}
          />
        ) : null}
      </SplitPackFrame>
    );
  }
  if (name === "split-tokens-choose" || name === "split-tokens-filling")
    return <TwoTokens joined={name === "split-tokens-filling"} />;
  if (name === "split-together") {
    const alone = gradeSplit({
      answers: gradeSplit().answers.map((a) => (a.holder === ME ? a : { ...a, holder: undefined })),
    });
    return (
      <SplitRunning
        back="/"
        screen={splitScreen(alone, ME, NOW)}
        pack={PACK}
        error={undefined}
        copied={false}
        taking={undefined}
        hasWallet
        together={{ moving: false, onMove: ignore }}
        onTake={ignore}
        onInvite={ignore}
        onConnect={ignore}
      />
    );
  }
  if (name === "split-choose") {
    return (
      <SplitPackFrame code={PACK.code}>
        <SplitPackView pack={PACK} questions={QUESTIONS} filling={[]} now={NOW} />
      </SplitPackFrame>
    );
  }
  if (name === "split-won") {
    const decided = gradeSplit({ state: "Closed", outcome: { card: CARD, answer: 0 } });
    const screen = splitScreen(decided, viewer, NOW);
    if (screen.card === undefined || screen.winner === undefined) throw new Error("Missing fixture outcome");
    return (
      <SplitResult
        split={decided.address}
        rarity={rarity}
        machine={PACK.code}
        screen={{ ...screen, card: screen.card, winner: screen.winner }}
        pack={PACK}
        card={{
          standard: "core",
          borrowable: true,
          address: CARD,
          name: "Glimmer Otter PSA 10",
          imageUrl: "/slab-glimmer-otter.webp",
          owner: ME,
        }}
        rip="done"
        onHandOver={ignore}
        onRipDone={ignore}
      />
    );
  }
  const split = gradeSplit();
  return (
    <SplitRunning
      screen={splitScreen(split, viewer, NOW)}
      pack={PACK}
      error={undefined}
      copied={false}
      taking={undefined}
      hasWallet={viewer !== undefined}
      onTake={ignore}
      onInvite={ignore}
      onConnect={ignore}
    />
  );
}
