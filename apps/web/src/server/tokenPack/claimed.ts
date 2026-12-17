// The list of claimed tokens: each published page's figures from the server that keeps the pages, priced by one
// CoinGecko read for every token, kept a minute here and shared by the edge for a minute, so a visitor costs CoinGecko
// nothing.

import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { ClaimedList, ClaimedToken } from "@/lib/tokenPack/claimed";
import type { Market } from "@/lib/tokenVerdict";
import { type CoinGecko, CoinGeckoUnavailable } from "../coingecko";
import { definiteCache } from "../definiteCache";
import { publicJson } from "../publicCache";
import { tokenNames } from "./read";

/** A published page's token and figures, as the server that keeps the pages answers them. */
export type ClaimedPage = Pick<
  ClaimedToken,
  "mint" | "claimedAt" | "packs" | "recentPacks" | "volume" | "earned"
>;

const KEPT_MS = 60_000;
const EDGE_SECONDS = 60;

const reply = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

function priced(pages: ClaimedPage[], markets: Map<string, Market>): ClaimedList {
  const tokens = pages.map((page): ClaimedToken => {
    const market = markets.get(page.mint);
    return {
      ...tokenNames(page.mint, market ?? { symbol: "" }),
      ...(market ? { priceUsd: market.priceUsd } : {}),
      ...(market?.marketCapUsd === undefined ? {} : { marketCapUsd: market.marketCapUsd }),
      ...page,
    };
  });
  return { tokens, attribution: ATTRIBUTION };
}

export function createClaimedTokens(deps: {
  list: () => Promise<ClaimedPage[]>;
  /** Undefined when the server has no CoinGecko key. */
  coingecko: () => CoinGecko | undefined;
  now?: () => number;
}) {
  const kept = definiteCache<ClaimedList>(KEPT_MS, deps.now);
  return {
    async handle(_request: Request): Promise<Response> {
      let pages: ClaimedPage[] | undefined;
      try {
        const list = await kept.get("all", async () => {
          pages = await deps.list();
          const coingecko = deps.coingecko();
          if (!coingecko) throw new CoinGeckoUnavailable();
          return priced(pages, await coingecko.markets(pages.map((p) => p.mint)));
        });
        return publicJson(list, EDGE_SECONDS);
      } catch (error) {
        // Without prices the figures still stand, but the answer is not kept or shared.
        if (pages && error instanceof CoinGeckoUnavailable) return reply(200, priced(pages, new Map()));
        return reply(503, { error: "The list of tokens is away for a moment. Try again shortly." });
      }
    },
  };
}
