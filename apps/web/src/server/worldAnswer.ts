import type { Network } from "@/lib/config";
import type { Market } from "@/lib/pm/market";

export type WorldAnswer = { markets: Market[]; results: Record<string, "yes" | "no" | null> };

const MAX_IDS = 12;
const MARKET_ID = /^[A-Za-z0-9][A-Za-z0-9-]{2,80}$/;

/** The World preview's open markets, and the result of each listed market id the list no longer holds. */
export async function answerWorld(
  url: URL,
  deps: {
    network: Network;
    load: () => Promise<Market[]>;
    read: (marketId: string) => Promise<"yes" | "no" | null | undefined>;
  },
): Promise<WorldAnswer> {
  if (deps.network !== "devnet") return { markets: [], results: {} };
  const markets = await deps.load();
  const asked = (url.searchParams.get("ids") ?? "")
    .split(",")
    .filter((id) => MARKET_ID.test(id))
    .slice(0, MAX_IDS);
  const results: WorldAnswer["results"] = {};
  for (const id of asked) {
    if (markets.some((m) => m.outside?.marketId === id)) {
      results[id] = null;
      continue;
    }
    const result = await deps.read(id);
    if (result !== undefined) results[id] = result;
  }
  return { markets, results };
}
