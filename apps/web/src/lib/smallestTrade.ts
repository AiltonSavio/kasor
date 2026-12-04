import { MARKETS, type MarketKey } from "./markets";

const CENT = 10_000n;
/** The price can rise between the Borrow and the order it pays for. */
const PRICE_HEADROOM_BPS = 500n;

/** Phoenix fills whole lots and has no other floor: no smallest deposit, no smallest order value. */
export function lotsBought(input: {
  principal: bigint;
  leverage: number;
  price: bigint;
  lotDecimals: number;
}): bigint {
  return (input.principal * BigInt(input.leverage) * 10n ** BigInt(input.lotDecimals)) / input.price;
}

/** The least to borrow for a trade that still buys one lot if the price rises by the headroom. */
export function smallestTrade(input: { market: MarketKey; leverage: number; price: bigint }): bigint {
  const lotsPerUnit = 10n ** BigInt(MARKETS[input.market].lotDecimals);
  const least = ceilDiv(
    input.price * (10_000n + PRICE_HEADROOM_BPS),
    10_000n * lotsPerUnit * BigInt(input.leverage),
  );
  return ceilDiv(least, CENT) * CENT;
}

export function perpsRange(
  range: { min: bigint; max: bigint },
  smallest: bigint | undefined,
): { min: bigint; max: bigint } | undefined {
  const min = smallest !== undefined && smallest > range.min ? smallest : range.min;
  return min > range.max ? undefined : { min, max: range.max };
}

export function lotSize(market: MarketKey): string {
  return `${1 / 10 ** MARKETS[market].lotDecimals} ${market}`;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
