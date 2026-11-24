/**
 * The prices between which an option is offered, in USD micro-units of a $1 contract. At 97 cents or above, or 3 cents or below,
 * the market has all but decided, so there is nothing worth a Player's borrowed money. The only place these two numbers live.
 */
export const PRICE_BAND = { min: 30_000n, max: 970_000n } as const;

export function inBand(price: bigint): boolean {
  return price > PRICE_BAND.min && price < PRICE_BAND.max;
}
