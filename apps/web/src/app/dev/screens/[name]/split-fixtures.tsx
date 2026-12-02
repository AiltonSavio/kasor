// DEV ONLY: the Pack Split's screens (ticket 109) with fixed data and no wallet or server, for ui-baseline and design checks.
"use client";

import { SplitPackFrame, SplitPackView } from "@/components/SplitPackScreen";
import { SplitResult, SplitRunning } from "@/components/SplitPage";
import type { QuestionPrices, SplitSummary } from "@/lib/packSplit/types";
import { splitScreen } from "@/lib/packSplit/view";
import { categoryOf, type Pack, packName } from "@/lib/packs";

export const SPLIT_FIXTURES = [
  "split-choose",
  "split-filling",
  "split-filling-visitor",
  "split-buying",
  "split-refunded",
  "split-won",
  "split-lost",
] as const;
export type SplitFixtureName = (typeof SPLIT_FIXTURES)[number];

const NOW = 1_800_000_000;
const ME = "Me11111111111111111111111111111111111111111";
const BEN = "RghiLB3WWCoFfRZJwPLAvSQE1vD2zqhetAv24tDAidu";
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

function gradeSplit(over: Partial<SplitSummary> = {}): SplitSummary {
  return {
    address: "Split1111111111111111111111111111111111111",
    id: "8",
    state: "Open",
    machine: PACK.code,
    question: "grade",
    title: "What grade?",
    answers: [
      { label: "PSA 10", price: "8900000", holder: ME, refunded: false },
      { label: "PSA 9", price: "7480000", holder: BEN, refunded: false },
      { label: "PSA 8 or lower", price: "2830000", refunded: false },
      { label: "Not PSA", price: "5780000", refunded: false },
    ],
    joinDeadline: NOW + 1_320,
    buyDeadline: NOW + 1_920,
    decideDeadline: NOW + 90_000,
    ...over,
  };
}

const ignore = () => undefined;

export function SplitFixture({ name }: { name: SplitFixtureName }) {
  if (name === "split-choose") {
    return (
      <SplitPackFrame code={PACK.code}>
        <SplitPackView pack={PACK} questions={QUESTIONS} filling={[]} now={NOW} />
      </SplitPackFrame>
    );
  }
  if (name === "split-won" || name === "split-lost") {
    const decided = gradeSplit({ state: "Closed", outcome: { card: CARD, answer: 0 } });
    const screen = splitScreen(decided, name === "split-won" ? ME : BEN, NOW);
    return (
      <SplitResult
        split={decided.address}
        machine={PACK.code}
        screen={{ ...screen, card: CARD, winner: 0 }}
        pack={PACK}
        card={{
          standard: "core",
          borrowable: true,
          address: CARD,
          name: "2023 #080 Slowbro PSA 10",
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
      screen={splitScreen(split, name === "split-filling-visitor" ? undefined : ME, NOW)}
      pack={PACK}
      error={undefined}
      copied={false}
      taking={undefined}
      hasWallet={name === "split-filling-visitor"}
      onTake={ignore}
      onInvite={ignore}
      onConnect={ignore}
    />
  );
}
