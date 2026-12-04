import { formatUsdc } from "./money";
import type { SimulatedTrade, TradeStatus } from "./trade";

export function tradeStatus(
  trade: Pick<SimulatedTrade, "status"> & Partial<Pick<SimulatedTrade, "entryPrice" | "exitPrice">>,
): { state: TradeStatus; text: string } {
  const filled = trade.entryPrice === undefined ? undefined : `filled at ${formatUsdc(trade.entryPrice)}`;
  if (trade.status === "requested") return { state: "requested", text: "Order sent · not filled yet" };
  if (trade.status === "open") return { state: "open", text: filled ? `Open · ${filled}` : "Open" };
  const closed = trade.exitPrice === undefined ? "Closed" : `Closed at ${formatUsdc(trade.exitPrice)}`;
  return { state: "closed", text: filled ? `${closed} · ${filled}` : closed };
}
