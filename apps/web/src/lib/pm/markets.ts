import type { Market } from "./market";

export async function fetchMarkets(signal?: AbortSignal): Promise<Market[]> {
  const res = await fetch("/api/pm/markets", { signal, cache: "no-store" });
  if (!res.ok) throw new Error("Markets could not be read.");
  return ((await res.json()) as { markets: Market[] }).markets;
}
