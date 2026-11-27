/** Your Cards shows its "No Cards yet" invitation only when there is nothing at all: no Card, no sale and no share waiting. */
export function showsNoCards(counts: { cards: number; sold: number; claimable: bigint }): boolean {
  return counts.cards === 0 && counts.sold === 0 && counts.claimable === 0n;
}
