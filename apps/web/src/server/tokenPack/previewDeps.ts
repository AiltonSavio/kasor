import type { PreviewToken } from "@/lib/linkPreview";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { CoinGeckoNoPrice, CoinGeckoUnavailable } from "../coingecko";
import { catalogueToSellFrom } from "../packCatalogue";
import type { PreviewDeps } from "./previewFacts";
import { canonicalPage } from "./published";
import { tokenCoinGecko, tokenLimiter } from "./runtime";

/** Every link preview's CoinGecko read counts under this one key in the token screens' limit. */
const PREVIEW_KEY = "link-preview";

function named(listed: PreviewToken): PreviewToken | undefined {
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
    const coingecko = tokenCoinGecko();
    if (!coingecko) return undefined;
    // Chat apps ask for previews, not visitors: past the limit a preview is drawn without the token, never an error.
    if (!(await tokenLimiter.hit(PREVIEW_KEY)).ok) throw new CoinGeckoUnavailable();
    try {
      const read = await coingecko.market(mint);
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
