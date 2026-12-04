import { LEVERAGES } from "./borrow";
import { MARKETS, type MarketKey } from "./markets";
import { formatUsdc } from "./money";

const CENT = 10_000n;
/**
 * Room for the price to rise, in basis points. The ticket offers amounts with the most room; the check before the Deposit
 * asks for less, so an amount the ticket offered is not refused over a tick, and still leaves room until the order.
 */
export const PRICE_ROOM = { offered: 500n, checked: 200n } as const;

/** Phoenix fills whole lots and has no other floor: no smallest deposit, no smallest order value. */
export function lotsBought(input: {
  principal: bigint;
  leverage: number;
  price: bigint;
  lotDecimals: number;
}): bigint {
  return (input.principal * BigInt(input.leverage) * 10n ** BigInt(input.lotDecimals)) / input.price;
}

/** The least to borrow for a trade that still buys one lot if the price rises by the room given. */
export function smallestTrade(input: {
  market: MarketKey;
  leverage: number;
  price: bigint;
  room: keyof typeof PRICE_ROOM;
}): bigint {
  const lotsPerUnit = 10n ** BigInt(MARKETS[input.market].lotDecimals);
  const least = ceilDiv(
    input.price * (10_000n + PRICE_ROOM[input.room]),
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

/** What a trade needs, in the Player's words, and what may need less: more leverage while there is more. */
export function smallestTradeWords(input: { market: MarketKey; leverage: number; smallest: bigint }): {
  needs: string;
  less: string;
} {
  const more = input.leverage < Math.max(...LEVERAGES);
  return {
    needs: `A ${input.market} trade at ${input.leverage}x needs ${formatUsdc(input.smallest)}`,
    less: more ? "More leverage needs less, and another market may." : "Another market may need less.",
  };
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
