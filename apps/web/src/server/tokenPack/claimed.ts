// Kasor's list of tokens: each token's figures from the server that keeps the pages, priced by one CoinGecko read for
// every token, then filled to two pages with Solana's largest tokens that have no figures yet. It is kept a minute here
// and shared by the edge for a minute, so a visitor costs CoinGecko nothing.

import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { ClaimedList, ClaimedPage, ClaimedToken } from "@/lib/tokenPack/claimed";

export type { ClaimedPage };

import type { Market } from "@/lib/tokenVerdict";
import { type CoinGecko, CoinGeckoUnavailable, type LargeToken } from "../coingecko";
import { definiteCache } from "../definiteCache";
import { publicJson } from "../publicCache";
import { tokenNames } from "./read";

/** A priced list is kept and shared a minute; one CoinGecko couldn't price ten seconds, then CoinGecko is asked again. */
const KEPT_SECONDS = { priced: 60, unpriced: 10 };

/** While Kasor has fewer tokens, Solana's largest fill the list to this many: two pages. */
const FILL_TO = 24;

/** The list's own figures of a page: an origin built before the list dropped a figure may still send it. */
const figuresOf = ({ mint, claimed, claimedAt, packs, recentPacks, volume }: ClaimedPage): ClaimedPage => ({
  mint,
  claimed,
  ...(claimedAt === undefined ? {} : { claimedAt }),
  packs,
  recentPacks,
  volume,
});

function priced(sent: ClaimedPage[], markets: Map<string, Market>, largest: LargeToken[]): ClaimedList {
  const pages = sent.map(figuresOf);
  const large = new Map(largest.map((t) => [t.mint, t]));
  const tokens = pages.map((page): ClaimedToken => {
    const market = markets.get(page.mint);
    const known = large.get(page.mint);
    if (!market && known) return { ...known, ...page };
    return {
      ...tokenNames(page.mint, market ?? { symbol: "" }),
      ...(market ? { priceUsd: market.priceUsd } : {}),
      ...(market?.marketCapUsd === undefined ? {} : { marketCapUsd: market.marketCapUsd }),
      ...page,
    };
  });
  const listed = new Set(pages.map((p) => p.mint));
  const fill = largest
    .filter((t) => !listed.has(t.mint))
    .slice(0, Math.max(0, FILL_TO - tokens.length))
    .map((t): ClaimedToken => ({ ...t, claimed: false, packs: 0, recentPacks: 0, volume: "0" }));
  return { tokens: [...tokens, ...fill], attribution: ATTRIBUTION };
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
      const [markets, largest] = await Promise.all([
        pages.length ? coingecko.markets(pages.map((p) => p.mint)) : new Map<string, Market>(),
        coingecko.largest(),
      ]);
      return { list: priced(pages, markets, largest), seconds: KEPT_SECONDS.priced };
    } catch (error) {
      if (!(error instanceof CoinGeckoUnavailable)) throw error;
      // The figures stand without prices.
      return { list: priced(pages, new Map(), []), seconds: KEPT_SECONDS.unpriced };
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
