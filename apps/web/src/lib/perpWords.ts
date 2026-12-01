/** What the screens say about the perp trade a Loan paid for: practice on devnet, a real Phoenix order on mainnet. */

import { SIMULATED_RESULT_LINE } from "@/lib/simulated";
import { formatUsdc } from "./money";
import { type FilledTrade, liquidationPriceOf, type SimulatedTrade } from "./trade";

/**
 * The liquidation price to show: Phoenix's own for a real trade (undefined when Phoenix reports none), the
 * 1/leverage estimate for practice.
 */
export function shownLiquidation(trade: FilledTrade): bigint | undefined {
  if (!trade.simulated)
    return trade.phoenix?.liquidation === undefined ? undefined : BigInt(trade.phoenix.liquidation);
  return liquidationPriceOf(trade.side, trade.leverage, trade.entryPrice);
}

/** Under the result on the wait's last screen. */
export function perpResultLines(trade: SimulatedTrade): string[] {
  if (trade.entryPrice === undefined) return [];
  const filled = trade as FilledTrade;
  const liquidation = shownLiquidation(filled);
  return [
    `Entry ${formatUsdc(filled.entryPrice)}`,
    ...(liquidation === undefined ? [] : [`Liquidation ${formatUsdc(liquidation)}`]),
    ...(trade.simulated ? [SIMULATED_RESULT_LINE] : []),
  ];
}
