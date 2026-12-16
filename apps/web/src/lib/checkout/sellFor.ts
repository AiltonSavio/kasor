export { afterSale, type SwapTermsSeen } from "../checkoutRun/afterSale";

/** Which Sell she pressed: the sale's USDC kept, or swapped into the token her Purchase came from. */
export type SellFor = "usdc" | "token";

/** A token amount in its base units. */
export type TokenUnits = { amount: bigint; decimals: number };

/** `about`: the sale's worth in the token, which the gold button names. */
export type TokenSaleOffer = { symbol: string; image?: string; about: TokenUnits };

/** Whether a token Purchase offers Sell for the token, and what it shows. */
export function tokenSaleOffer({
  destination,
  swapsHere,
  route,
  symbol,
  image,
  worth,
}: {
  /** The token the Purchase came from; null for a USDC Purchase. */
  destination: string | null;
  /** Sales are swapped on this network (mainnet). */
  swapsHere: boolean;
  /** What the sale's USDC buys by the swap route quoted now, in the token's base units; none when no route takes it. */
  route: bigint | undefined;
  symbol: string | undefined;
  image?: string;
  /** The sale's worth in the token at CoinGecko's price, as the server read it. */
  worth: { mint: string; decimals: number; amount: string } | undefined;
}): TokenSaleOffer | undefined {
  if (destination === null || !symbol) return undefined;
  // The button always says how much of the token: a token with no price has no Sell for it.
  const priced = worth?.mint === destination && worth.amount !== "0" ? worth : undefined;
  if (!priced) return undefined;
  // Where the sale is swapped the button names what the route pays; a rehearsal has no route and names its worth.
  if (!swapsHere)
    return { symbol, image, about: { amount: BigInt(priced.amount), decimals: priced.decimals } };
  return route ? { symbol, image, about: { amount: route, decimals: priced.decimals } } : undefined;
}

export const TWO_APPROVALS =
  "Two approvals: the sale, then the swap. If the swap fails you hold the USDC and can swap again.";

/**
 * What stands under a token Purchase's choices. A sale that is one approval needs no words: it sells and swaps, or
 * nothing happened. Only a sale that takes two says so, and a token its creator still controls says what they can do.
 */
export function saleNote(
  destination: string | null | undefined,
  sale: TokenSaleOffer | undefined,
  twoApprovals: boolean,
  /** What the token's creator can still do to it (`creatorPowers`). */
  creatorCan?: string,
): string | undefined {
  if (destination == null) return undefined;
  if (sale)
    return [twoApprovals ? TWO_APPROVALS : undefined, creatorCan].filter(Boolean).join(" ") || undefined;
  return "No swap into this token is available right now. You keep the USDC.";
}
