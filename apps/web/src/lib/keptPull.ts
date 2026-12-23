import type { CardPull } from "./checkout/session";
import type { Reveal } from "./flow";
import type { PurchaseView } from "./purchaseView";

/**
 * A Card opened without its rip in this tab: its Pack, the vault's label and the insured value it was pulled at, as
 * Kasor kept them. The viewer's pull in its checkout's record (`pull`) has them, also for a Card a game gave; else
 * the viewer's own Purchase. The public record carries no label, and its insured value can differ from the pull's, which
 * is the one the Buyback Price is computed from.
 */
export function withKeptPull(
  reveal: Reveal,
  purchases: readonly PurchaseView[] | undefined,
  pull?: CardPull,
): Reveal {
  const kept = pull ?? purchases?.find((p) => p.card?.address === reveal.card.address)?.card;
  if (!kept) return reveal;
  return {
    ...reveal,
    packType: pull?.pack ?? reveal.packType,
    card: {
      ...reveal.card,
      rarity: reveal.card.rarity || kept.rarity,
      insuredValue: reveal.card.insuredValue ?? kept.insuredValue,
    },
  };
}

/** The Card's newest pull on Kasor, when this wallet made it. Another's says nothing of how this one got the Card. */
export const pullBy = (wallet: string | undefined, pull: CardPull | undefined) =>
  wallet !== undefined && pull?.wallet === wallet ? pull : undefined;

/** A Card's insured value on Kasor: the one it was pulled at when known, else its public record's. */
export function insuredOf(reveal: Reveal, recorded: number | undefined): number | undefined {
  return reveal.card.insuredValue ?? recorded;
}
