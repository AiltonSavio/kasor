import { type BetState, betState, type Position } from "./state";

/**
 * The fee the sandbox charges, in basis points of the trade value. One real build read on 2026-11-24 (a $5 order on a Polymarket-sourced
 * market) estimated $0.126 on $4.86 of trade value, 2.6%; Jupiter's own page says 2% plus Polymarket's platform fee. The real order's
 * estimate replaces this the moment there is one.
 */
export const SIM_FEE_BPS = 260n;
/** How long the sandbox leaves an order unfilled, as a keeper would. */
export const SIM_FILL_DELAY_SECONDS = 20n;
/** A winning position nobody claims is claimed for the Player by Jupiter's keepers this long after the result. */
const AUTO_CLAIM_SECONDS = 24n * 3600n;
const MIN_ORDER = 5_000_000n;
const CENT = 10_000n;
const CONTRACT_STEP = 10_000n; // fills round down to 0.01 of a contract
const MICRO = 1_000_000n;

/** A real market's price now and, once known, its real result. Times are Unix seconds. */
export type SimMarket = {
  marketId: string;
  closeTime: bigint;
  yesPriceUsd: bigint | null;
  noPriceUsd: bigint | null;
  result: "yes" | "no" | null;
  /** When the result became known. */
  resolvedAt: bigint | null;
};

export type SimBet = {
  /** Never a real order: the sandbox has no Jupiter to place one with. */
  simulated: true;
  marketId: string;
  isYes: boolean;
  placedAt: bigint;
  fillsAt: bigint;
  closeTime: bigint;
  priceUsd: bigint;
  contractsMicro: bigint;
  costMicro: bigint;
  feeMicro: bigint;
  claimedAt: bigint | null;
};

/** Buys against the real market's current price: the contracts that the amount buys after the fee, rounded down as a real fill is. */
export function placeSimulatedBet(input: {
  market: Pick<SimMarket, "marketId" | "closeTime" | "yesPriceUsd" | "noPriceUsd"> & Partial<SimMarket>;
  side: "yes" | "no";
  amount: bigint;
  now: bigint;
  /** A Forecast round settles in the swap itself: no keeper delay. */
  instant?: boolean;
}): SimBet {
  const { market, side, amount, now } = input;
  const price = side === "yes" ? market.yesPriceUsd : market.noPriceUsd;
  if (price === null || price <= 0n) throw new Error(`This market has no price for ${side.toUpperCase()}`);
  if (amount < MIN_ORDER) throw new Error("The amount is below the smallest order");
  const tradeValue = (amount * 10_000n) / (10_000n + SIM_FEE_BPS);
  let contracts = ((tradeValue * MICRO) / price / CONTRACT_STEP) * CONTRACT_STEP;
  const feeFor = (cost: bigint) => ((cost * SIM_FEE_BPS) / 10_000n / CENT + 1n) * CENT;
  let cost = (contracts * price) / MICRO;
  while (contracts > 0n && cost + feeFor(cost) > amount) {
    contracts -= CONTRACT_STEP;
    cost = (contracts * price) / MICRO;
  }
  return {
    simulated: true,
    marketId: market.marketId,
    isYes: side === "yes",
    placedAt: now,
    fillsAt: input.instant ? now : now + SIM_FILL_DELAY_SECONDS,
    closeTime: market.closeTime,
    priceUsd: price,
    contractsMicro: contracts,
    costMicro: cost,
    feeMicro: feeFor(cost),
    claimedAt: null,
  };
}

/** The bet's state at `now`, worked out through the same function as a real position so the Card shows both alike. */
export function simulatedState(
  bet: SimBet,
  market: Pick<SimMarket, "result" | "resolvedAt">,
  now: bigint,
): BetState {
  const filled = now >= bet.fillsAt;
  const closed = now >= bet.closeTime;
  const known = closed && market.result !== null && market.resolvedAt !== null && now >= market.resolvedAt;
  const won = known && (market.result === "yes") === bet.isYes;
  const autoClaimed = known && market.resolvedAt !== null && now >= market.resolvedAt + AUTO_CLAIM_SECONDS;
  const claimed = won && ((bet.claimedAt !== null && now >= bet.claimedAt) || autoClaimed);
  const position: Position = {
    pubkey: null,
    marketId: bet.marketId,
    openedAt: null,
    eventTitle: null,
    outcomeTitle: null,
    closeTime: null,
    avgPriceUsd: bet.priceUsd,
    markPriceUsd: null,
    valueUsd: null,
    costUsd: bet.costMicro,
    pnlUsd: null,
    isYes: bet.isYes,
    contractsMicro: filled ? bet.contractsMicro : 0n,
    openOrders: filled ? 0 : 1,
    claimable: won && !claimed,
    claimed,
    marketStatus: closed ? "closed" : "open",
    result: known ? market.result : null,
  };
  return betState({ order: filled ? "filled" : "created", position });
}

/** The Player claims a win. Given the market, refuses a bet that has not won. */
export function claimSimulated(
  bet: SimBet,
  now: bigint,
  market?: Pick<SimMarket, "result" | "resolvedAt">,
): SimBet {
  if (market) {
    const state = simulatedState(bet, market, now);
    if (state.kind !== "won") throw new Error("This bet has not won");
  }
  return { ...bet, claimedAt: now };
}
