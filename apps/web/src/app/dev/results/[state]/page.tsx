"use client";
import { QueryClientProvider } from "@tanstack/react-query";
import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { ResultPanel } from "@/components/tokens/RoomResult";
import { NETWORK } from "@/lib/config";
import { newDataClient } from "@/lib/data/client";
import type { Pack } from "@/lib/packs";
import home from "../../../../../test/fixtures/home/packs.json";
import { answerFetch, fixtureAnswer } from "../../fixtureFetch";
import { battleResultFixture } from "../battleResultFixture";
import { fixtureCards, fixtureMints, resultFixture } from "../resultFixture";

function answer(url: string) {
  const { pathname } = new URL(url, "http://fixture");
  const card = fixtureCards.find(({ address }) => pathname === `/api/cards/${address}/data`);
  if (card) return { json: { facts: [], fullName: card.fullName, imageUrl: card.image } };
  const token = Object.entries(fixtureMints).find(([mint]) => pathname === `/api/tokens/${mint}`);
  if (!token) return fixtureAnswer(url, home.packs as Pack[]);
  const [mint, symbol] = token;
  const image = `/dev/token-logos/leader-${symbol.toLowerCase()}.png`;
  return { json: { mint, symbol, name: symbol, network: "mainnet", decimals: 5, image } };
}

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const { state } = use(params);
  const result = state.startsWith("battle-") ? battleResultFixture(state.slice(7)) : resultFixture(state);
  if (process.env.NODE_ENV === "production" || NETWORK !== "devnet" || !result) notFound();
  const [client] = useState(newDataClient);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const stop = answerFetch(answer);
    setReady(true);
    return stop;
  }, []);
  if (!ready) return null;
  return (
    <QueryClientProvider client={client}>
      <ResultPanel result={result} seat={state === "shared" ? 1 : undefined} />
    </QueryClientProvider>
  );
}
