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

/** A priced list is kept and shared a minute; one CoinGecko couldn't price ten seconds, then CoinGecko is asked again. */
const KEPT_SECONDS = { priced: 60, unpriced: 10 };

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
  type Kept = { list: ClaimedList; seconds: number };
  const kept = definiteCache<Kept>(({ seconds }) => seconds * 1000, deps.now);
  async function read(): Promise<Kept> {
    const pages = await deps.list();
    try {
      const coingecko = deps.coingecko();
      if (!coingecko) throw new CoinGeckoUnavailable();
      const markets = await coingecko.markets(pages.map((p) => p.mint));
      return { list: priced(pages, markets), seconds: KEPT_SECONDS.priced };
    } catch (error) {
      if (!(error instanceof CoinGeckoUnavailable)) throw error;
      // The figures stand without prices.
      return { list: priced(pages, new Map()), seconds: KEPT_SECONDS.unpriced };
    }
  }
  return {
    async handle(_request: Request): Promise<Response> {
      try {
        const { list, seconds } = await kept.get("all", read);
        return publicJson(list, seconds);
      } catch {
        return Response.json(
          { error: "The list of tokens is away for a moment. Try again shortly." },
          { status: 503, headers: { "cache-control": "no-store" } },
        );
      }
    },
  };
}
