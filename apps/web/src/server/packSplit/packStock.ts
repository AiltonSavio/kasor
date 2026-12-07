import type { Network } from "@/lib/config";
import table from "./pack-stock.json";
import type { StockValues } from "./pricing";

/** A pack's stock as `scripts/read-pack-stock.ts` last read it. */
export function checkedInStock(network: Network, code: string): StockValues | undefined {
  return checkedInStocks(network)[code];
}

export function checkedInStocks(network: Network): Record<string, StockValues> {
  return (table as unknown as Record<Network, Record<string, StockValues>>)[network];
}
