import { drawDeadline } from "@kasor/sdk";
import { drawLimit, type Limits } from "../borrow";
import type { Reveal } from "../flow";

export type PaySource = { kind: "wallet" } | { kind: "card"; card: string };

export type PayOptions = {
  wallet: { balance: bigint | undefined; enough: boolean };
  cards: { reveal: Reveal; max: bigint }[];
  chosen: PaySource;
};

export function payOptions(input: {
  balance: bigint | undefined;
  price: bigint;
  cards: readonly Reveal[];
  limits: Limits;
  picked?: PaySource;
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
  // A wallet the Player picked stands even when short: a token they hold can pay the rest.
  const pickedStands = picked?.kind === "wallet" || cards.some((c) => c.reveal.card.address === picked?.card);
  const chosen: PaySource =
    picked && pickedStands
      ? picked
      : enough || !first
        ? { kind: "wallet" }
        : { kind: "card", card: first.reveal.card.address };
  return { wallet: { balance, enough: balance !== undefined && balance >= price }, cards, chosen };
}
