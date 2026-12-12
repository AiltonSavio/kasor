import type { Eligibility, TokenPackRow } from "./token";

export type PackFilter = { franchise?: string; price?: number };

export const STATE_WORDS: Record<Eligibility, string> = {
  available: "Available",
  limited: "Limited",
  unavailable: "Unavailable",
};

export function packPrices(rows: readonly { price: number }[]) {
  return [...new Set(rows.map((r) => r.price))].sort((a, b) => a - b);
}

/** The franchises and prices the Packs have, each once, in the order the Packs come. */
export function packFilters(rows: readonly TokenPackRow[]): {
  franchises: TokenPackRow["franchise"][];
  prices: number[];
} {
  const franchises = new Map<string, TokenPackRow["franchise"]>();
  for (const row of rows)
    if (!franchises.has(row.franchise.id)) franchises.set(row.franchise.id, row.franchise);
  return {
    franchises: [...franchises.values()],
    prices: packPrices(rows),
  };
}

export function filterRows(rows: readonly TokenPackRow[], filter: PackFilter): TokenPackRow[] {
  return rows.filter(
    (r) =>
      (filter.franchise === undefined || r.franchise.id === filter.franchise) &&
      (filter.price === undefined || r.price === filter.price),
  );
}
