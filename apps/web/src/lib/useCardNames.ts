"use client";

import { useQueries } from "@tanstack/react-query";
import { displayName } from "./cardName";
import { cardDataRead } from "./data/cards";

/** A Card's full name from its record, where the name on chain is cut short (32 characters). */
export function useCardNames(
  cards: { card: string; name: string }[],
): (card: string, onChain: string) => string {
  const cut = [...new Set(cards.filter((c) => c.name.length >= 32).map((c) => c.card))];
  const records = useQueries({ queries: cut.map((card) => cardDataRead(card)) });
  return (card, onChain) => displayName(onChain, records[cut.indexOf(card)]?.data?.fullName);
}
