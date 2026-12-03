export function showsNoCards(counts: { cards: number; sold: number; claimable: bigint }): boolean {
  return counts.cards === 0 && counts.sold === 0 && counts.claimable === 0n;
}
