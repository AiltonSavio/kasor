// Kasor's list of tokens: each token's figures from the server that keeps the pages, priced by one CoinGecko read for
// every token, then filled to two pages with Solana's largest tokens that have no figures yet. It is kept a minute here
// and shared by the edge for a minute, so a visitor costs CoinGecko nothing.

import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { ClaimedList, ClaimedPage, ClaimedToken } from "@/lib/tokenPack/claimed";

export type { ClaimedPage };

import type { Market } from "@/lib/tokenVerdict";
import { type CoinGecko, CoinGeckoUnavailable, type LargeToken, type Listing } from "../coingecko";
import { definiteCache } from "../definiteCache";
import { publicJson } from "../publicCache";
import { metadataNames, type TokenMetadata, type TokenMetadataReader } from "../tokenMetadata";
import { tokenNames } from "./read";

/** A priced list is kept and shared a minute; one CoinGecko couldn't price ten seconds, then CoinGecko is asked again. */
const KEPT_SECONDS = { priced: 60, unpriced: 10 };

/** While Kasor has fewer tokens, Solana's largest fill the list to this many: two pages. */
const FILL_TO = 24;

/** The list's own figures of a page: an origin built before the list dropped a figure may still send it. */
const figuresOf = ({
  mint,
  claimed,
  claimedAt,
  offers,
  packs,
  recentPacks,
  volume,
}: ClaimedPage): ClaimedPage => ({
  mint,
  claimed,
  ...(claimedAt === undefined ? {} : { claimedAt }),
  ...(offers === undefined ? {} : { offers }),
  packs,
  recentPacks,
  volume,
});

function priced(
  sent: ClaimedPage[],
  markets: Map<string, Market>,
  listings: Map<string, Listing>,
  metadata: Map<string, TokenMetadata>,
  largest: LargeToken[],
): ClaimedList {
  const pages = sent.map(figuresOf);
  const large = new Map(largest.map((t) => [t.mint, t]));
  const tokens = pages.map((page): ClaimedToken => {
    const market = markets.get(page.mint);
    const known = large.get(page.mint);
    if (!market && known) return { ...known, ...page };
    if (market) {
      return {
        ...tokenNames(page.mint, market),
        priceUsd: market.priceUsd,
        ...(market.marketCapUsd === undefined ? {} : { marketCapUsd: market.marketCapUsd }),
        ...page,
      };
    }
    const listing = listings.get(page.mint);
    if (listing && (listing.name || listing.symbol || listing.image)) {
      return { ...tokenNames(page.mint, listing), ...page };
    }
    const meta = metadata.get(page.mint);
    if (meta) {
      return { ...metadataNames(page.mint, meta), fromMetadata: true, ...page };
    }
    return { ...tokenNames(page.mint, { symbol: "" }), ...page };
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
  /** On-chain metadata fallback when CoinGecko has no listing for a mint yet. */
  metadata?: TokenMetadataReader;
  now?: () => number;
}) {
  type Kept = { list: ClaimedList; seconds: number };
  const kept = definiteCache<Kept>(({ seconds }) => seconds * 1000, deps.now);
  async function readMetadata(
    pages: ClaimedPage[],
    markets: Map<string, Market>,
    listings: Map<string, Listing>,
    largest: LargeToken[],
  ): Promise<Map<string, TokenMetadata>> {
    const out = new Map<string, TokenMetadata>();
    if (!deps.metadata) return out;
    const large = new Set(largest.map((t) => t.mint));
    const missing = pages
      .map((p) => p.mint)
      .filter((mint) => {
        if (markets.has(mint) || large.has(mint)) return false;
        const listing = listings.get(mint);
        return !(listing && (listing.name || listing.symbol || listing.image));
      });
    await Promise.all(
      [...new Set(missing)].map(async (mint) => {
        const meta = await deps.metadata?.read(mint);
        if (meta) out.set(mint, meta);
      }),
    );
    return out;
  }
  async function read(): Promise<Kept> {
    const pages = await deps.list();
    try {
      const coingecko = deps.coingecko();
      if (!coingecko) throw new CoinGeckoUnavailable();
      const mints = pages.map((p) => p.mint);
      const [markets, largest] = await Promise.all([
        pages.length ? coingecko.markets(mints) : new Map<string, Market>(),
        coingecko.largest(),
      ]);
      // Reuses `markets`' warm cache so a follow-up read of listed-but-unpriced tokens costs no extra request.
      const listings = pages.length ? await coingecko.listings(mints) : new Map<string, Listing>();
      const metadata = await readMetadata(pages, markets, listings, largest);
      return { list: priced(pages, markets, listings, metadata, largest), seconds: KEPT_SECONDS.priced };
    } catch (error) {
      if (!(error instanceof CoinGeckoUnavailable)) throw error;
      // The figures stand without prices.
      return { list: priced(pages, new Map(), new Map(), new Map(), []), seconds: KEPT_SECONDS.unpriced };
    }
  }
  return {
    async handle(_request: Request): Promise<Response> {
      try {
        const { list, seconds } = await kept.get("all", read);
        return publicJson(list, seconds, (deps.now ?? Date.now)() + Math.floor(seconds * 500));
      } catch {
        return Response.json(
          { error: "The list of tokens is away for a moment. Try again shortly." },
          { status: 503, headers: { "cache-control": "no-store" } },
        );
      }
    },
  };
}
