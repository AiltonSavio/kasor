import type { CardDetails } from "@/server/cardData";
import { shareInFlight } from "./inFlight";

const reading = new Map<string, Promise<CardDetails | undefined>>();
/** The route gives Collector Crypt four seconds; a request that has no answer by now is not going to get one. */
const CARD_DATA_TIMEOUT_MS = 6_000;

/**
 * What our server knows about a Card beyond its slab and price (`/api/cards/<card>/data`). A Card's screen wants it in
 * several places at once (its facts, its full name, its figures, the rip's details): they share one request, which is given
 * up after six seconds so that one stalled request cannot hold them all. None, without an error, when the route refuses,
 * cannot be reached or does not answer in time.
 */
export function fetchCardData(
  card: string,
  doFetch: typeof fetch = fetch,
  timeoutMs = CARD_DATA_TIMEOUT_MS,
): Promise<CardDetails | undefined> {
  return shareInFlight(reading, card, async () => {
    try {
      const res = await doFetch(`/api/cards/${encodeURIComponent(card)}/data`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res.ok ? ((await res.json()) as CardDetails) : undefined;
    } catch {
      return undefined;
    }
  });
}
