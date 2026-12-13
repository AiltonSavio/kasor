import { buildSections, type YoursRow } from "./yoursSections";

/** The Cards bought for one token (`null`: bought with USDC alone) and what they are worth. */
export type TokenGroup = {
  token: string | null;
  cards: number;
  /** USDC base units. */
  value: bigint;
  /** About how many of the token the group is worth, where the token has a price. */
  about?: number;
};

export type CollectionTotals = {
  /** What every Card is worth in USDC base units. */
  value: bigint;
  /** What the wallet owes, only when one of its Cards carries a Loan. */
  owed?: bigint;
  /** The summed profit and loss, only when the wallet has a perp or a bet. */
  positions?: bigint;
  /** By token, largest value first; Cards bought with USDC alone last. */
  byToken: TokenGroup[];
};

type Facts = {
  rows: readonly YoursRow[];
  /** The token each Card was bought for, by the Card's address; a Card bought with USDC alone is not in it. */
  origins: ReadonlyMap<string, string>;
  /** A token's price in dollars, by mint, where one is known. */
  prices: Readonly<Record<string, number | undefined>>;
};

function groups(rows: readonly YoursRow[], origins: Facts["origins"], prices: Facts["prices"]): TokenGroup[] {
  const by = new Map<string | null, TokenGroup>();
  for (const r of rows) {
    if (r.kind === "loose-bet") continue;
    const token = origins.get(r.card) ?? null;
    const group = by.get(token) ?? { token, cards: 0, value: 0n };
    group.cards += 1;
    group.value += r.value;
    by.set(token, group);
  }
  return [...by.values()]
    .map((g) => {
      const price = g.token ? prices[g.token] : undefined;
      return price && price > 0 ? { ...g, about: Number(g.value) / 1e6 / price } : g;
    })
    .sort(tokenOrder);
}

/** Tokens worth most first; Cards bought with USDC alone last. */
export function tokenOrder(
  a: { token: string | null; value: bigint },
  b: { token: string | null; value: bigint },
) {
  if (a.token === null || b.token === null) return a.token === b.token ? 0 : a.token === null ? 1 : -1;
  return a.value === b.value ? 0 : a.value < b.value ? 1 : -1;
}

export function collectionTotals({ rows, origins, prices }: Facts): CollectionTotals {
  const { totals } = buildSections([...rows]);
  const owes = rows.some((r) => r.kind !== "loose-bet" && r.owed !== undefined);
  const holds = rows.some((r) => r.kind !== "owned");
  return {
    value: totals.cards,
    byToken: groups(rows, origins, prices),
    ...(owes ? { owed: totals.owed } : {}),
    ...(holds ? { positions: totals.positions } : {}),
  };
}
