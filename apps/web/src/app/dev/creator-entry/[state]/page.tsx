"use client";

import { notFound } from "next/navigation";
import { use } from "react";
import { MyPages, VerifyCreator } from "@/components/tokens/Creator";
import { CreatorEntryView, type MintLookup } from "@/components/tokens/CreatorEntryView";

import "@/app/token-pack/preview/preview.css";

/** Ben opens Manage its page and pastes a mint: each state of what the entry found, before Preview. */
const SOL = "So11111111111111111111111111111111111111112";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const FIXTURES: Record<string, { text: string; lookup: MintLookup; invalid?: boolean }> = {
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
};

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const fixture = FIXTURES[use(params).state];
  if (!fixture) notFound();
  const { mint } = fixture.lookup;
  return (
    <main className="token-studio">
      <CreatorEntryView
        ready
        text={fixture.text}
        onText={() => {}}
        lookup={fixture.lookup}
        invalid={!!fixture.invalid}
        onPreview={() => {}}
      >
        {mint && <VerifyCreator mint={mint} />}
        <MyPages open={() => {}} />
      </CreatorEntryView>
    </main>
  );
}
