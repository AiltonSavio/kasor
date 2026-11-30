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

export type ClosedSides = Record<string, "Lost" | "No winning tokens left">;
export function closedPositionSides(
  markets: { market: string; winner: number; yes: string; no: string }[],
  owned: Set<string>,
): ClosedSides {
  const closed: ClosedSides = {};
  for (const m of markets) {
    if (m.winner !== 1 && m.winner !== 2) continue;
    const won = m.winner === 1 ? "yes" : "no";
    closed[`${m.market}:${won === "yes" ? "no" : "yes"}`] = "Lost";
    if (!owned.has(m[won])) closed[`${m.market}:${won}`] = "No winning tokens left";
  }
  return closed;
}
