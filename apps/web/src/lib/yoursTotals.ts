import { buildSections, type YoursRow } from "./yoursSections";
import type { Shelf } from "./yoursShelves";

/** One shelf's line in the totals: its token, how many Cards it holds and what they are worth in USDC base units. */
export type TokenGroup = { token: Shelf["token"]; cards: number; value: bigint };

export type CollectionTotals = {
  /** What every Card is worth in USDC base units. */
  value: bigint;
  /** What the wallet owes, only when one of its Cards carries a Loan. */
  owed?: bigint;
  /** The summed profit and loss, only when the wallet has a perp or a bet. */
  positions?: bigint;
  /** One line per shelf, in the shelves' order. */
  byToken: TokenGroup[];
};

export function collectionTotals({
  rows,
  shelves,
}: {
  rows: readonly YoursRow[];
  shelves: readonly Shelf[];
}): CollectionTotals {
  const { totals } = buildSections([...rows]);
  const owes = rows.some((r) => r.kind !== "loose-bet" && r.owed !== undefined);
  const holds = rows.some((r) => r.kind !== "owned");
  return {
    value: totals.cards,
    byToken: shelves.map((s) => ({ token: s.token, cards: s.cards.length, value: s.value })),
    ...(owes ? { owed: totals.owed } : {}),
    ...(holds ? { positions: totals.positions } : {}),
  };
}
