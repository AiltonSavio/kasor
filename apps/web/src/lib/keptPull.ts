import type { Reveal } from "./flow";
import type { PurchaseView } from "./purchaseView";

/**
 * A Card opened without its rip in this tab: the vault's label and the insured value it was pulled at, as Kasor kept
 * them when it bought the Card. The public record carries no label, and its insured value can differ from the pull's,
 * which is the one the Buyback Price is computed from.
 */
export function withKeptPull(reveal: Reveal, purchases: readonly PurchaseView[] | undefined): Reveal {
  const kept = purchases?.find((p) => p.card?.address === reveal.card.address)?.card;
  if (!kept) return reveal;
  return {
    ...reveal,
    card: {
      ...reveal.card,
      rarity: reveal.card.rarity || kept.rarity,
      insuredValue: reveal.card.insuredValue ?? kept.insuredValue,
    },
  };
}

/** A Card's insured value on Kasor: the one it was pulled at when known, else its public record's. */
export function insuredOf(reveal: Reveal, recorded: number | undefined): number | undefined {
  return reveal.card.insuredValue ?? recorded;
}
