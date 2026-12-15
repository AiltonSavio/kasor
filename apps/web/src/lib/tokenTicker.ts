/** A ticker as text: one dollar sign before the symbol, also when CoinGecko's symbol brings its own ("$WIF"). */
export const cashtag = (symbol: string): string => `$${symbol.trim().replace(/^\$+/, "")}`;

/** One token as a price line names it: CoinGecko's name, ticker, picture, price and day's change. */
export type TokenTicker = {
  mint: string;
  name: string;
  symbol: string;
  image?: string;
  priceUsd: number;
  /** The day's change in percent, when CoinGecko states one for the token itself. */
  change24h?: number;
};
