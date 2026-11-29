import type { PmSide } from "./market";

export type Holding = { market: string; title: string; side: PmSide };
export function unlinkedHoldings(
  markets: { market: string; title: string; yes: string; no: string }[],
  ownedMints: Set<string>,
  linked: Pick<Holding, "market" | "side">[],
) {
  const known = new Set(linked.map((p) => `${p.market}:${p.side}`));
  const holdings: Holding[] = [];
  for (const market of markets) {
    for (const side of ["yes", "no"] as const) {
      if (ownedMints.has(market[side]) && !known.has(`${market.market}:${side}`))
        holdings.push({ market: market.market, title: market.title, side });
    }
  }
  return holdings;
}
