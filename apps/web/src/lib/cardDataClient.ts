import type { CardDetails } from "@/server/cardData";
import { shareInFlight } from "./inFlight";

const reading = new Map<string, Promise<CardDetails | undefined>>();

/**
 * What our server knows about a Card beyond its slab and price (`/api/cards/<card>/data`). A Card's screen wants it in
 * several places at once (its facts, its full name, its figures, the rip's details): they share one request. None, without
 * an error, when the route refuses or cannot be reached.
 */
export function fetchCardData(card: string, doFetch: typeof fetch = fetch): Promise<CardDetails | undefined> {
  return shareInFlight(reading, card, async () => {
    try {
      const res = await doFetch(`/api/cards/${encodeURIComponent(card)}/data`);
      return res.ok ? ((await res.json()) as CardDetails) : undefined;
    } catch {
      return undefined;
    }
  });
}
