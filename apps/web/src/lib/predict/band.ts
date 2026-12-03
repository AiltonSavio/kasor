export const PRICE_BAND = { min: 30_000n, max: 970_000n } as const;

export function inBand(price: bigint): boolean {
  return price > PRICE_BAND.min && price < PRICE_BAND.max;
}
