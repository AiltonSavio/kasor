"use client";
import { notFound } from "next/navigation";
import { use } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { CreatorEntryView, type MintLookup } from "@/components/tokens/CreatorEntryView";
import { Connected, entryPack } from "../../creator-fixtures";

const SOL = "So11111111111111111111111111111111111111112";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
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

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const fixture = FIXTURES[use(params).state];
  if (!fixture) notFound();
  const entry = (
    <main className="page token-studio">
      <SiteHeader />
      <CreatorEntryView
        ready
        pack={entryPack}
        text={fixture.text}
        onText={() => {}}
        lookup={fixture.lookup}
        invalid={!!fixture.invalid}
        onPreview={() => {}}
        access={fixture.lookup.state === "found" ? "You can publish" : undefined}
      />
    </main>
  );
  return <Connected listed={fixture.wallet === "listed"}>{entry}</Connected>;
}
