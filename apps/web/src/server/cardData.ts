export type CardFact = { label: string; value: string };

/**
 * The seam for what we can show about a Card beyond its slab and Buyback Price: grade, cert, population, a market
 * ask. `research/card-data-sources.md` lists what Collector Crypt serves keylessly; none of it is wired yet, and no
 * number is invented in its place. When a source is chosen it is read here, and the card screen shows the facts
 * through `CardData` with no other change.
 */
export async function cardFacts(_card: string): Promise<CardFact[]> {
  return [];
}
