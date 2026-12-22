export const ATTRIBUTION = {
  text: "Powered by CoinGecko API",
  url: "https://www.coingecko.com/en/api?utm_source=kasor&utm_medium=referral",
} as const;

/**
 * The one credit a screen shows, as CoinGecko's attribution guide words and links it. Its API terms ask for a credit on
 * every plan, so the footer keeps it on each page, and a sheet or a checkout window that hides the footer has its own.
 */
export const PRICE_CREDIT = {
  text: "Price data by CoinGecko",
  url: "https://www.coingecko.com/?utm_source=kasor&utm_medium=referral",
} as const;
