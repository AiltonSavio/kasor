import { type OwnedRow, sortOwned, type YoursRow } from "./yoursSections";
import { tokenOrder } from "./yoursTotals";

/** The kept Cards bought for one token (`null`: bought with USDC alone), newest pull first. */
export type Shelf = { token: string | null; value: bigint; cards: OwnedRow[] };

/** Kept Cards with no Loan, on a shelf per token; a Card with a Loan, a trade or a bet keeps its own section. */
export function shelvesOf(rows: readonly YoursRow[], origins: ReadonlyMap<string, string>): Shelf[] {
  const by = new Map<string | null, Shelf>();
  for (const r of rows) {
    if (r.kind !== "owned" || r.owed !== undefined) continue;
    const token = origins.get(r.card) ?? null;
    const shelf = by.get(token) ?? { token, value: 0n, cards: [] };
    shelf.value += r.value;
    shelf.cards.push(r);
    by.set(token, shelf);
  }
  return [...by.values()].map((s) => ({ ...s, cards: sortOwned(s.cards, "newest") })).sort(tokenOrder);
}

/** What a shelf shows of its token, once read: its mark, its name, its ticker and its price in dollars. */
export type ShelfToken = { name: string; symbol: string; image?: string; priceUsd?: number };
export type ShelfTokens = Readonly<Record<string, ShelfToken | undefined>>;

/** A token not read yet is named by its mint's ends; a Card bought with USDC alone sits on the USDC shelf. */
export function shelfName(token: string | null, tokens: ShelfTokens): string {
  if (token === null) return "USDC";
  return tokens[token]?.name ?? `${token.slice(0, 4)}…${token.slice(-4)}`;
}
