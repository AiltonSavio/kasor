"use client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BoardResult, Standings } from "@/components/tokens/Board";
import { newDataClient } from "@/lib/data/client";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { Delta, Week } from "@/lib/games/board";
import { answerFetch, type FixtureAnswer } from "../../fixtureFetch";

export function FixtureStandings({
  week,
  delta,
  logos,
}: {
  delta?: Delta;
  week: Week & { now: number };
  logos: Record<string, string>;
}) {
  const [fixture] = useState(() => {
    const client = newDataClient();
    const answers = new Map<string, FixtureAnswer>();
    for (const { mint, symbol } of week.rows) {
      const identity = {
        mint,
        symbol,
        name: symbol,
        network: "mainnet" as const,
        decimals: 5,
        image: `/dev/token-logos/leader-${logos[mint]}.png`,
      };
      client.setQueryData(mintIdentityRead(mint).queryKey, identity);
      answers.set(`/api/tokens/${mint}`, { json: identity });
    }
    return { client, answers };
  });
  useEffect(() => answerFetch((url) => fixture.answers.get(url)), [fixture]);
  return (
    <QueryClientProvider client={fixture.client}>
      {delta ? <BoardResult now={week.now} delta={delta} /> : <Standings fixture={week} />}
    </QueryClientProvider>
  );
}
