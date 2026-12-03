import type { Candle } from "../../priceHistory";
import { closeTrade, fillTrade, isFilled, loadTrade, type SimulatedTrade, saveTrade } from "../../trade";
import { AT_ONCE, every, type Venue } from "../venue";
import { candlesDue, markAt, PRICE_EVERY_MS, points, readCandles, type TradeFacts, tradeOpen } from "./trade";

/** A practice perps trade: no order anywhere, marked against Coinbase's spot price. */
export const practice: Venue<"practice", SimulatedTrade, TradeFacts> = {
  key: "practice",
  recall: (ref, store) => {
    const trade = loadTrade(ref, store);
    return trade?.simulated ? trade : undefined;
  },
  start: () => ({ candles: [] }),
  looks: {
    price: (trade, _facts, env) => env.reads.price(trade.market),
    candles: readCandles,
  },
  absorb(trade, facts, look, value, at, ctx) {
    if (look === "candles") return { stored: trade, facts: { ...facts, candles: value as Candle[] } };
    const price = value as bigint;
    const next =
      trade.status === "requested"
        ? fillTrade(trade, price, at)
        : ctx.loan === null && tradeOpen(trade)
          ? closeTrade(trade, price, at)
          : trade;
    const changed = next !== trade;
    return {
      stored: next,
      facts: { ...facts, price, ...(changed ? { changedAt: at } : {}) },
      save: changed,
    };
  },
  ended(trade, facts, at) {
    if (!tradeOpen(trade)) return { stored: trade, facts };
    return { stored: closeTrade(trade, facts.price ?? trade.entryPrice, at), facts, save: true };
  },
  due(trade, facts, looked, ctx) {
    if (trade.status === "closed") return {};
    const closedSince =
      ctx.loan === null && ctx.closedAt !== undefined && (looked.price?.at ?? -1) < ctx.closedAt;
    return {
      price: closedSince && isFilled(trade) ? AT_ONCE : every(PRICE_EVERY_MS, looked.price, facts.changedAt),
      candles: candlesDue(trade, looked),
    };
  },
  show: (trade, facts, ctx) => ({
    trade,
    price: facts.price,
    mark: isFilled(trade) ? markAt(trade, facts.price) : undefined,
    points: points(trade, facts, ctx.now),
  }),
  offers: () => [],
  save: (trade, store) => saveTrade(trade, store),
};
