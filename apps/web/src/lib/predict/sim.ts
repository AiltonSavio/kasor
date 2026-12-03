import { type BetState, betState, type Position } from "./state";

export const SIM_FEE_BPS = 260n;
export const SIM_FILL_DELAY_SECONDS = 20n;
const MIN_ORDER = 5_000_000n;
const CENT = 10_000n;
const CONTRACT_STEP = 10_000n;
const MICRO = 1_000_000n;

export type SimMarket = {
  marketId: string;
  closeTime: bigint;
  yesPriceUsd: bigint | null;
  noPriceUsd: bigint | null;
  result: "yes" | "no" | null;
  resolvedAt: bigint | null;
};

export type SimBet = {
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

export function placeSimulatedBet(input: {
  market: Pick<SimMarket, "marketId" | "closeTime" | "yesPriceUsd" | "noPriceUsd"> & Partial<SimMarket>;
  side: "yes" | "no";
  amount: bigint;
  now: bigint;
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

export function simulatedState(
  bet: SimBet,
  market: Pick<SimMarket, "result" | "resolvedAt">,
  now: bigint,
): BetState {
  const filled = now >= bet.fillsAt;
  const closed = now >= bet.closeTime;
  const known = closed && market.result !== null && market.resolvedAt !== null && now >= market.resolvedAt;
  const won = known && (market.result === "yes") === bet.isYes;
  const claimed = won;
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
