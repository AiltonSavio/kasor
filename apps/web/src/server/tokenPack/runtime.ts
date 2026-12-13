import { NETWORK } from "@/lib/config";
import { CoinGeckoUnavailable, coinGeckoKeys, createCoinGecko } from "../coingecko";
import { sharedLimiter } from "../limiter";
import { freshCatalogue } from "../packCatalogue";
import { stockSource } from "../stockSource";
import { createTokenPackApi } from "./api";
import { CATALOGUE_REFRESH_AGE_MS } from "./eligibility";
import { anyOpen, judgeTokenPack, openPackCodes, type TokenPackDeps } from "./read";
import { createRouteReader } from "./routes";

const keys = coinGeckoKeys(process.env);
const coingecko = keys.pro || keys.demo ? createCoinGecko({ keys }) : undefined;

const shared: Omit<TokenPackDeps, "coingecko"> = {
  routes: createRouteReader(),
  catalogue: () => freshCatalogue(CATALOGUE_REFRESH_AGE_MS),
  stock: () => stockSource(),
  network: NETWORK,
};

/** The one set of token screen handlers this server runs: its caches and limits are shared with the purchase checks. */
export const tokenPackApi = createTokenPackApi({
  ...shared,
  coingecko: coingecko && (() => coingecko),
  limiter: sharedLimiter("token-packs", { windowMs: 60_000, max: 30 }),
});

/**
 * The purchase's checks, on the same caches: the verdict of one Pack for a token, and whether any Pack can be opened
 * for it. Both throw `CoinGeckoUnavailable` when CoinGecko can't be read or this server has no key.
 */
export const tokenPackEligibility = {
  forPack: (mint: string, code: string) =>
    judgeTokenPack(mint, code, { ...shared, coingecko: needCoinGecko() }),
  anyOpen: (mint: string) => anyOpen(mint, { ...shared, coingecko: needCoinGecko() }),
  /** The codes of every Pack a checkout may offer for the token now, judged in one report. */
  openPacks: (mint: string, saleUsdc?: bigint) =>
    openPackCodes(mint, { ...shared, coingecko: needCoinGecko() }, saleUsdc),
};

function needCoinGecko() {
  if (!coingecko) throw new CoinGeckoUnavailable();
  return coingecko;
}
