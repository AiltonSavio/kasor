import { PRODUCT_NAME } from "@/lib/brand";
import { categoryOf, packName } from "@/lib/packs";
import type { SplitSummary } from "./types";
import { formatPrice } from "./view";

export type SplitInvite = {
  title: string;
  description: string;
  /** "Pokémon Meadow · $25"; undefined when the split could not be read. */
  pack?: string;
  question?: string;
  seats: { label: string; price: string; free: boolean }[];
};

const PITCH = "take the answer you think is true, and if it is, the Card is yours.";

/** What a shared split link shows in a chat or a post: its title, its line and the image's seats. */
export function splitInvite(split: SplitSummary | undefined, now: number): SplitInvite {
  if (!split?.machine)
    return {
      title: `A Pack Split on ${PRODUCT_NAME}`,
      description:
        "Split a pack with friends: each takes an answer about the Card inside, and the true answer gets the Card.",
      seats: [],
    };
  const total = split.answers.reduce((sum, a) => sum + BigInt(a.price), 0n);
  const price = Math.round(Number(total) / 1e6);
  const name = packName({ code: split.machine, category: categoryOf(split.machine), price });
  const filling = split.state === "Open" && split.joinDeadline > now;
  const seats = split.answers.map((a) => ({
    label: a.label,
    price: formatPrice(BigInt(a.price)),
    free: filling && a.holder === undefined,
  }));
  const free = split.answers.filter((_, i) => seats[i]?.free);
  const cheapest = free.reduce<bigint | undefined>(
    (low, a) => (low === undefined || BigInt(a.price) < low ? BigInt(a.price) : low),
    undefined,
  );
  const left =
    cheapest === undefined
      ? "No seat is left in this one."
      : `${free.length} of ${seats.length} seats free, from ${formatPrice(cheapest)}.`;
  return {
    title: `${split.title} · Pack Split on ${PRODUCT_NAME}`,
    description: `Split a $${price} ${name} pack: ${PITCH} ${left}`,
    pack: `${name} · $${price}`,
    question: split.title,
    seats,
  };
}
