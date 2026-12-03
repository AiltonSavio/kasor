// How a Player pays for a split seat (ticket 77, mockup P1): from the wallet, or with a Loan against one of their Cards.
import { drawDeadline } from "@kasor/sdk";
import { drawLimit, type Limits } from "../borrow";
import type { Reveal } from "../flow";

export type PaySource = { kind: "wallet" } | { kind: "card"; card: string };

export type PayOptions = {
  wallet: { balance: bigint | undefined; enough: boolean };
  /** The Cards that can borrow exactly the seat's price now, each with the most it can borrow. */
  cards: { reveal: Reveal; max: bigint }[];
  chosen: PaySource;
};

/**
 * The Player's pick while it can still pay; else the wallet when it holds the price (or its balance is not read yet), else
 * the first Card that can borrow it, else the wallet (its button says how much more it needs).
 */
export function payOptions(input: {
  balance: bigint | undefined;
  price: bigint;
  cards: readonly Reveal[];
  limits: Limits;
  picked?: PaySource;
  /** Unix seconds: a Card whose buyback ends too soon for a Loan is not offered. */
  now: bigint;
}): PayOptions {
  const { balance, price, picked } = input;
  const enough = balance === undefined || balance >= price;
  const cards = input.cards.flatMap((reveal) => {
    const { range } = drawLimit(reveal.buyback, input.limits);
    const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
    const fits = range && price >= range.min && price <= range.max;
    return fits && drawDeadline({ limits: input.limits, windowEnd, now: input.now }).ok
      ? [{ reveal, max: range.max }]
      : [];
  });
  const first = cards[0];
  const pickedStands =
    picked?.kind === "wallet" ? enough : cards.some((c) => c.reveal.card.address === picked?.card);
  const chosen: PaySource =
    picked && pickedStands
      ? picked
      : enough || !first
        ? { kind: "wallet" }
        : { kind: "card", card: first.reveal.card.address };
  return { wallet: { balance, enough: balance !== undefined && balance >= price }, cards, chosen };
}
