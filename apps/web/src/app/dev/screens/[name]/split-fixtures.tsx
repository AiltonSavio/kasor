"use client";

import { address } from "@solana/kit";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { SplitPackFrame, SplitPackView } from "@/components/SplitPackScreen";
import { SplitPage, SplitResult, SplitRunning, SplitRunningWithToken } from "@/components/SplitPage";
import type { SplitPayFixture } from "@/components/SplitPanel";
import { SplitSeatRows } from "@/components/SplitSeats";
import { TokenPaySheet } from "@/components/TokenPaySheet";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { SPEC_LIMITS } from "@/lib/borrow";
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
  "split-choose-pay",
  "split-choose-reading",
  "split-token-list",
  "split-token-can-pay",
  "split-token-thin",
  "split-token-cant-pay",
  "split-token-mainnet-only",
  "split-token-take",
  "split-filling",
  "split-filling-visitor",
  "split-filling-token",
  "split-buying",
  "split-opening",
  "split-reimbursing",
  "split-reimbursed",
  "split-refunding",
  "split-live",
  "split-live-ben",
  "split-rip",
  "split-rip-lost",
  "split-refunded",
  "split-won",
  "split-lost",
  "split-decided",
  "yours-split-seats",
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

/** A wallet short of the seat's price, and two Cards that can borrow it: the B1 row of the bet sheet. */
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
  const viewer =
    name === "split-choose" || name === "split-decided"
      ? undefined
      : name === "split-live-ben" || name === "split-lost" || name === "split-rip-lost"
        ? BEN
        : name === "split-filling-visitor" || name === "split-filling-token"
          ? "FEyMaoeTEPFw9ouWDqXzQs5BqRzmmJdXRsGpbaqsFTLB"
          : ME;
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
  const play = name === "split-rip" || name === "split-rip-lost";
  const [rip, setRip] = useState<"on" | "handed" | "done">(play ? "on" : "done");
  if (name === "split-live" || name === "split-live-ben") return <SplitPage split={gradeSplit().address} />;
  if (name === "yours-split-seats") {
    const decided = gradeSplit({
      address: "Split2222222222222222222222222222222222222",
      state: "Closed",
      outcome: { card: CARD, answer: 1 },
    });
    return (
      <div className="page">
        <SiteHeader />
        <main className="cards-screen">
          <h1 className="terms-title">Your Cards</h1>
          <SplitSeatRows
            splits={[
              { split: gradeSplit(), pack: PACK },
              { split: decided, pack: PACK },
            ]}
            owner={ME}
            now={NOW}
            watched={() => false}
          />
        </main>
      </div>
    );
  }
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
  if (name === "split-choose" || name === "split-choose-pay" || name === "split-choose-reading") {
    return (
      <SplitPackFrame code={PACK.code}>
        <SplitPackView
          pack={PACK}
          questions={QUESTIONS}
          filling={[]}
          now={NOW}
          payFixture={
            name === "split-choose-pay"
              ? PAY
              : name === "split-choose-reading"
                ? { ...PAY, held: undefined }
                : undefined
          }
        />
      </SplitPackFrame>
    );
  }
  if (play || name === "split-won" || name === "split-lost" || name === "split-decided") {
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
        rip={rip}
        onHandOver={() => setRip("handed")}
        onRipDone={() => setRip("done")}
      />
    );
  }
  if (name === "split-filling-token" && viewer) {
    const split = gradeSplit();
    return (
      <SplitRunningWithToken
        wallet={{
          name: "Fixture wallet",
          address: address(viewer),
          signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
        }}
        split={split}
        screen={splitScreen(split, viewer, NOW)}
        pack={PACK}
        error={undefined}
        copied={false}
        taking={undefined}
        hasWallet
        onTake={ignore}
        onTaken={ignore}
        onInvite={ignore}
        onConnect={ignore}
      />
    );
  }
  const split = gradeSplit();
  if (name === "split-refunding" || name === "split-refunded") {
    split.state = "Refunding";
    for (const seat of split.answers) seat.refunded = name === "split-refunded";
  } else if (
    name === "split-buying" ||
    name === "split-opening" ||
    name === "split-reimbursing" ||
    name === "split-reimbursed"
  ) {
    split.state = name === "split-buying" ? "Full" : name === "split-reimbursed" ? "Reimbursed" : "Paid";
    if (name === "split-reimbursing") split.decideDeadline = NOW - 1;
    split.answers.forEach((seat, i) => {
      seat.holder ??= `Seat${i}${BEN.slice(5)}`;
    });
  }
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
