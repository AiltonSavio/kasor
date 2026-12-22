"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { TokenFindView } from "@/components/tokens/TokenFindView";
import { TokenFrame } from "@/components/tokens/TokenFrame";
import { TokenTiles } from "@/components/tokens/TokensView";
import { newDataClient } from "@/lib/data/client";
import type { Pack } from "@/lib/packs";
import type { ClaimedSort } from "@/lib/tokenPack/claimed";
import { LISTED } from "./my-tokens-fixtures";

const SLABS = ["fox", "whale", "beetle", "heron"].map((name) => `/slab-${name}.webp`);
const TRENDS = LISTED.slice(0, 6).map((token, n) => ({
  mint: token.mint,
  name: token.name,
  symbol: token.symbol,
  image: token.image,
  change24h: [4.7, -3.2, 12.4, -0.8, 6.1, -14.6][n],
}));
/** The third community offers no Pokémon Pack, so its tile shows one it does offer. */
const TOKENS = LISTED.map((token, n) =>
  n === 4 ? { ...token, offers: ["onepiece_25", "onepiece_50", "onepiece_100", "onepiece_500"] } : token,
);

/** The home as a first visit finds it: the trends, four Cards round the search, and the first six tokens. */
export function HomeFixture({ packs }: { packs: Pack[] }) {
  const [sort, setSort] = useState<ClaimedSort>("hot");
  const [client] = useState(newDataClient);
  return (
    <QueryClientProvider client={client}>
      <TokenFrame>
        <div className="tk-home" data-ready="true">
          <TokenFindView
            query=""
            trends={TRENDS}
            slabs={SLABS}
            report={undefined}
            onQuery={() => undefined}
          />
          <TokenTiles tokens={TOKENS} packs={packs} sort={sort} onSort={setSort} />
        </div>
      </TokenFrame>
    </QueryClientProvider>
  );
}
