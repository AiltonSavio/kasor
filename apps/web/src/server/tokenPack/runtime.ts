import { NETWORK } from "@/lib/config";
import { coinGeckoKeys, createCoinGecko } from "../coingecko";
import { sharedLimiter } from "../limiter";
import { catalogue } from "../packCatalogue";
import { createTokenPackApi } from "./api";
import { tokenRefusal } from "./read";

const keys = coinGeckoKeys(process.env);
const coingecko = keys.pro || keys.demo ? createCoinGecko({ keys }) : undefined;

/** The one set of token screen handlers this server runs: its CoinGecko cache is shared with the checkout's checks. */
export const tokenPackApi = createTokenPackApi({
  catalogue,
  network: NETWORK,
  coingecko: coingecko && (() => coingecko),
  limiter: sharedLimiter("token-packs", { windowMs: 60_000, max: 30 }),
});

/** Whether a sale is not swapped into the token (`authorityProblem`). Nothing unread refuses. */
export const tokenRefused = async (mint: string) =>
  coingecko ? (await tokenRefusal(mint, "", coingecko)) !== undefined : false;

/** The codes of the Packs on sale, whatever the token: what a checkout may offer and a community page may list. */
export const packsOnSale = async () => ((await catalogue())?.packs ?? []).map((pack) => pack.code);
