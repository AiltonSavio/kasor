import type { TokenTicker } from "./tokenTicker";

/** What the yellow ribbon across a slab carries: the page's token, or Kasor's wordmark with no token. */
export type Ribbon = {
  /** Changes whenever the tape must be drawn again. */
  key: string;
  text: string;
  mark: "kasor" | { image: string } | undefined;
};

/** A day's move as the home strip says it: one decimal under 100%, none above. */
export function changeWords(percent: number): string {
  const size = Math.abs(percent);
  const digits = size >= 100 ? 0 : 1;
  const sign = percent > 0 ? "+" : percent < 0 ? "−" : "";
  return `${sign}${size.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

/** Any token price in plain digits: four figures under a dollar, cents up to a thousand, whole dollars above. */
export function tokenPriceWords(usd: number): string {
  const words =
    usd >= 1000
      ? usd.toLocaleString("en-US", { maximumFractionDigits: 0 })
      : usd >= 0.5
        ? usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : usd.toLocaleString("en-US", { maximumSignificantDigits: 4, maximumFractionDigits: 20 });
  return `$${words}`;
}

/** Kasor's wordmark: a ribbon with no token, already printable (its seal needs no loading). */
export const KASOR_RIBBON = { key: "kasor", text: "Kasor", mark: "kasor" } as const satisfies Ribbon;

/** A token's ribbon: its mark, ticker, price and day's change (the name is too long for the band). */
export function ribbonOf(ticker: Omit<TokenTicker, "name">): Ribbon {
  const change = ticker.change24h === undefined ? undefined : changeWords(ticker.change24h);
  const text = [ticker.symbol, tokenPriceWords(ticker.priceUsd), change].filter(Boolean).join(" ");
  return {
    key: `${ticker.mint} ${text} ${ticker.image ?? ""}`,
    text,
    mark: ticker.image ? { image: ticker.image } : undefined,
  };
}
