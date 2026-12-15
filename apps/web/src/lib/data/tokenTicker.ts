import { queryOptions, skipToken } from "@tanstack/react-query";
import type { TokenTicker } from "../tokenTicker";
import { SHOWN_FOR } from "./client";

/** A token's name, ticker, picture, price and day's change, from `/api/tokens/<mint>/ticker`. */
export async function getTokenTicker(mint: string): Promise<TokenTicker> {
  const url = `/api/tokens/${encodeURIComponent(mint)}/ticker`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as TokenTicker;
}

/** Refreshed every minute while a screen shows it, as the price moves. */
export const tokenTickerRead = (mint: string | undefined) =>
  queryOptions({
    queryKey: ["token", mint ?? "", "ticker"],
    queryFn: mint ? () => getTokenTicker(mint) : skipToken,
    staleTime: SHOWN_FOR.tokenTicker,
    refetchInterval: SHOWN_FOR.tokenTicker,
  });
