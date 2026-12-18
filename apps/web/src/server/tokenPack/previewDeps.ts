import { WSOL_MINT } from "@/lib/tokenVerdict";
import { CoinGeckoNoPrice } from "../coingecko";
import { catalogueToSellFrom } from "../packCatalogue";
import type { PreviewDeps, PreviewFacts } from "./previewFacts";
import { canonicalPage } from "./published";
import { tokenCoinGecko } from "./runtime";

type Listed = { symbol: string; name?: string; image?: string; marketCapUsd?: number };

function named(listed: Listed): PreviewFacts["token"] {
  const symbol = listed.symbol || listed.name;
  if (!symbol && !listed.image) return undefined;
  return {
    symbol: symbol ?? "",
    ...(listed.name ? { name: listed.name } : {}),
    ...(listed.image ? { image: listed.image } : {}),
    ...(listed.marketCapUsd === undefined ? {} : { marketCapUsd: listed.marketCapUsd }),
  };
}

/** The reads a token link's preview makes on this server. */
export const previewDeps: PreviewDeps = {
  async market(mint) {
    try {
      const read = await tokenCoinGecko()?.market(mint);
      if (!read) return undefined;
      return named(
        mint === WSOL_MINT ? { ...read.market, symbol: read.market.symbol || "SOL" } : read.market,
      );
    } catch (error) {
      // A token nothing has traded lately still has its name and logo.
      if (error instanceof CoinGeckoNoPrice && error.listing) return named(error.listing);
      throw error;
    }
  },
  page: (mint) => canonicalPage(mint),
  packs: async () => (await catalogueToSellFrom())?.packs ?? [],
};
