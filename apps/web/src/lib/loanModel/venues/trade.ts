import { shownLiquidation } from "../../perpWords";
import { type Candle, chartPoints } from "../../priceHistory";
import { type FilledTrade, isFilled, type Mark, markTrade, type SimulatedTrade } from "../../trade";
import { type ChartPoint, every, type LookEnv, type Looked, type VenueCtx } from "../venue";

/** What a trade Venue (practice or Phoenix) keeps besides the stored trade. */
export type TradeFacts = {
  price?: bigint;
  candles: Candle[];
  /** The last price look changed the trade. */
  changed?: boolean;
};

export const PRICE_EVERY_MS = 10_000;
export const CANDLES_EVERY_MS = 60_000;

export const tradeOpen = (trade: SimulatedTrade): trade is FilledTrade =>
  trade.status !== "closed" && isFilled(trade);

export const readCandles = (trade: SimulatedTrade, _facts: unknown, env: LookEnv, ctx: VenueCtx) =>
  env.reads.candles(trade.market, Math.floor((trade.filledAt ?? 0) / 1000), Math.floor(ctx.now / 1000));

export const candlesDue = (trade: SimulatedTrade, looked: Looked) =>
  tradeOpen(trade) ? every(CANDLES_EVERY_MS, looked.candles) : undefined;

export function markAt(trade: FilledTrade, price: bigint | undefined): Mark {
  const at = trade.status === "closed" && trade.exitPrice ? trade.exitPrice : (price ?? trade.entryPrice);
  return { ...markTrade(trade, at), liquidationPrice: shownLiquidation(trade) };
}

export function points(trade: SimulatedTrade, facts: TradeFacts, now: number): ChartPoint[] {
  if (!isFilled(trade) || trade.filledAt === undefined) return [];
  return chartPoints(
    facts.candles,
    { time: Math.floor(trade.filledAt / 1000), price: trade.entryPrice },
    { time: Math.floor(now / 1000), price: facts.price ?? trade.entryPrice },
  );
}
