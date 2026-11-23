"use client";

import { useEffect, useState } from "react";
import { displayName } from "./cardName";

/**
 * Full names for Cards whose on-chain name was cut at 32 characters, from our cached card-data route. Returns the name
 * to show for each Card address: the full one when it is known, the on-chain one meanwhile and when it is not.
 */
export function useCardNames(
  cards: { card: string; name: string }[],
): (card: string, onChain: string) => string {
  const [full, setFull] = useState<Record<string, string>>({});
  const key = cards
    .filter((c) => c.name.length >= 32)
    .map((c) => c.card)
    .join(",");
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    for (const card of key.split(",")) {
      fetch(`/api/cards/${card}/data`)
        .then((r) => (r.ok ? (r.json() as Promise<{ fullName?: string }>) : undefined))
        .then((d) => {
          const name = d?.fullName;
          if (!cancelled && name) setFull((current) => ({ ...current, [card]: name }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [key]);
  return (card, onChain) => displayName(onChain, full[card]);
}
