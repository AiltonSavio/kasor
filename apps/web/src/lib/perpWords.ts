import { SIMULATED_RESULT_LINE } from "@/lib/simulated";
import { formatUsdc } from "./money";
import { type FilledTrade, liquidationPriceOf, type SimulatedTrade } from "./trade";

export function shownLiquidation(trade: FilledTrade): bigint | undefined {
  if (!trade.simulated)
    return trade.phoenix?.liquidation === undefined ? undefined : BigInt(trade.phoenix.liquidation);
  return liquidationPriceOf(trade.side, trade.leverage, trade.entryPrice);
}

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
