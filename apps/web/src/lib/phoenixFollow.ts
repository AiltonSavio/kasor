/** The live Card follows a real trade on Phoenix: its fill, Phoenix's liquidation price, and a close made on Phoenix. */
import type { MarketKey } from "./markets";
import { type PhoenixFill, phoenixPosition, phoenixShare } from "./phoenix";
import { closeTrade, fillTrade, type SimulatedTrade } from "./trade";

/** Empty reads in a row before a trade reads as closed: a lagging Phoenix node can answer an empty account once. */
export const EMPTY_READS_TO_CLOSE = 3;

/**
 * The trade as Phoenix shows it now (`traderState` from `GET /v1/trader/state/{owner}`). An order that may have gone through
 * fills at Phoenix's entry once the position shows. An open trade takes Phoenix's latest liquidation price, and closes at
 * the `EMPTY_READS_TO_CLOSE`th empty read in a row (`emptyReads` counts the ones before this read): at the price of `fill`,
 * the fill that ended it in Phoenix's history, which also says whether Phoenix liquidated it, or at `price` when there is no
 * such fill after the trade's own. A practice trade, or one already closed, comes back unchanged.
 */
export function followPhoenixTrade(
  trade: SimulatedTrade,
  traderState: unknown,
  price: bigint,
  now: number,
  emptyReads: number,
  fill?: PhoenixFill,
): { trade: SimulatedTrade; emptyReads: number } {
  if (trade.simulated || !trade.phoenix || trade.status === "closed") return { trade, emptyReads: 0 };
  const position = phoenixPosition(traderState, trade.market as MarketKey);
  if (!position) {
    const reads = emptyReads + 1;
    if (trade.status === "open" && trade.entryPrice !== undefined && reads >= EMPTY_READS_TO_CLOSE) {
      const ended = fill !== undefined && fill.at >= (trade.filledAt ?? 0) ? fill : undefined;
      // What of the account is the trade's stays on Phoenix until the Player moves it to their wallet.
      const left = phoenixShare(traderState, BigInt(trade.phoenix.collateralBefore ?? "0"));
      return {
        trade: {
          ...closeTrade(trade, ended?.price ?? price, now),
          phoenix: {
            ...trade.phoenix,
            ...(ended?.liquidated ? { liquidated: true } : {}),
            ...(left > 0n ? { left: left.toString() } : {}),
          },
        },
        emptyReads: reads,
      };
    }
    return { trade, emptyReads: reads };
  }
  const { liquidation: _old, ...phoenix } = trade.phoenix;
  const followed: SimulatedTrade = {
    ...(trade.status === "requested" ? fillTrade(trade, position.entry, now) : trade),
    phoenix: {
      ...phoenix,
      lots: position.lots.toString(),
      ...(position.liquidation === undefined ? {} : { liquidation: position.liquidation.toString() }),
    },
  };
  return { trade: followed, emptyReads: 0 };
}
