import { formatUsdc } from "./money";

/**
 * What giving the Card up means, in numbers, before the Player confirms: the Card is sold back, the debt is paid from the
 * sale and the rest is theirs. The price is the Buyback Price the Loan was drawn against; the sale itself is at Collector
 * Crypt's offer when it is made, so what the Player receives is "about" that.
 */
export function giveUpSentence(sellsFor: bigint, owed: bigint): string {
  const left = sellsFor > owed ? sellsFor - owed : 0n;
  return `Sold back for ${formatUsdc(sellsFor)}. You owe ${formatUsdc(owed)}, so you receive about ${formatUsdc(left)}. This cannot be undone.`;
}

/** Your Cards shows its "No Cards yet" invitation only when there is nothing at all: no Card, no sale and no share waiting. */
export function showsNoCards(counts: { cards: number; sold: number; claimable: bigint }): boolean {
  return counts.cards === 0 && counts.sold === 0 && counts.claimable === 0n;
}
