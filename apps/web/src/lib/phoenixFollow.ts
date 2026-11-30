/** The live Card follows a real trade on Phoenix: Phoenix's liquidation price, and a close the Player made on Phoenix. */
import type { MarketKey } from "./markets";
import { phoenixPosition } from "./phoenix";
import { closeTrade, isFilled, type SimulatedTrade } from "./trade";

/**
 * The trade as Phoenix shows it now (`traderState` from `GET /v1/trader/state/{wallet}`): open with Phoenix's latest
 * liquidation price, or closed at `price` once the account holds no position in the trade's market. A practice trade, or
 * one already closed, comes back unchanged.
 */
export function followPhoenixTrade(
  trade: SimulatedTrade,
  traderState: unknown,
  price: bigint,
  now: number,
): SimulatedTrade {
  if (trade.simulated || !trade.phoenix || trade.status === "closed" || !isFilled(trade)) return trade;
  const position = phoenixPosition(traderState, trade.market as MarketKey);
  if (!position) return closeTrade(trade, price, now);
  const { liquidation: _old, ...phoenix } = trade.phoenix;
  return {
    ...trade,
    phoenix: {
      ...phoenix,
      ...(position.liquidation === undefined ? {} : { liquidation: position.liquidation.toString() }),
    },
  };
}
