import { coinGeckoKeys, createCoinGecko } from "./coingecko";
import { createCoinRoutes } from "./coinRangeRoute";

/** One set of coin reads per server, so its caches and limits hold across both routes. */
export const coinRoutes = createCoinRoutes({
  coingecko: () => createCoinGecko({ keys: coinGeckoKeys(process.env) }),
});
