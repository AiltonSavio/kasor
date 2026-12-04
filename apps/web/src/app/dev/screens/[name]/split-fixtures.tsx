"use client";

import { address } from "@solana/kit";
import { SiteHeader } from "@/components/SiteHeader";
import { SplitPackFrame, SplitPackView } from "@/components/SplitPackScreen";
import { SplitResult, SplitRunning } from "@/components/SplitPage";
import type { SplitPayFixture } from "@/components/SplitPanel";
import { SplitSeatRows } from "@/components/SplitSeats";
import { useWallet, WalletContext } from "@/components/WalletContext";
import { SPEC_LIMITS } from "@/lib/borrow";
import type { QuestionPrices } from "@/lib/packSplit/types";
import { splitScreen } from "@/lib/packSplit/view";
import { categoryOf, type Pack, packName } from "@/lib/packs";
import { BEN, gradeSplit, ME, NOW } from "../../../../../test/fixtures/pack-split";

const SPLIT_FIXTURES = [
  "split-choose",
  "split-choose-pay",
  "split-choose-reading",
  "split-filling",
  "split-filling-visitor",
  "split-buying",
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

const QUESTIONS: QuestionPrices[] = [
  {
    id: "gen1",
    title: "Is it a Gen 1 Pokémon?",
    answers: [
      { label: "Gen 1 Pokémon", price: "9890000", odds: 38 },
      { label: "Anything else", price: "15110000", odds: 62 },
    ],
  },
  {
    id: "beat-the-pack",
    title: "Worth $25 or more?",
    answers: [
      { label: "Under $25", price: "8370000", odds: 48 },
      { label: "$25 or more", price: "16630000", odds: 52 },
    ],
  },
  {
    id: "grade",
    title: "What grade?",
    answers: [
      { label: "PSA 10", price: "8900000", odds: 26 },
      { label: "PSA 9", price: "7480000", odds: 38 },
      { label: "PSA 8 or lower", price: "2830000", odds: 8 },
      { label: "Not PSA", price: "5780000", odds: 28 },
    ],
  },
  {
    id: "tier",
    title: "Which tier?",
    answers: [
      { label: "Common", price: "14950000", odds: 76 },
      { label: "Uncommon", price: "6240000", odds: 19 },
      { label: "Rare", price: "2860000", odds: 4 },
      { label: "Epic", price: "950000", odds: 1 },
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

export function SplitFixture({ name }: { name: SplitFixtureName }) {
  const context = useWallet();
  const viewer =
    name === "split-choose" || name === "split-decided"
      ? undefined
      : name === "split-lost"
        ? BEN
        : name === "split-filling-visitor"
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
  if (name === "split-won" || name === "split-lost" || name === "split-decided") {
    const decided = gradeSplit({ state: "Closed", outcome: { card: CARD, answer: 0 } });
    const screen = splitScreen(decided, viewer, NOW);
    if (screen.card === undefined || screen.winner === undefined) throw new Error("Missing fixture outcome");
    return (
      <SplitResult
        split={decided.address}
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
  const split =
    name === "split-buying"
      ? gradeSplit({
          state: "Full",
          answers: gradeSplit().answers.map((a, i) => ({
            ...a,
            holder: a.holder ?? `Seat${i}${BEN.slice(5)}`,
          })),
        })
      : name === "split-refunded"
        ? gradeSplit({
            state: "Refunding",
            answers: gradeSplit().answers.map((a) => ({ ...a, refunded: true })),
          })
        : gradeSplit();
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
