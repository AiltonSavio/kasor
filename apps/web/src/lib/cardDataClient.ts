import type { CardDetails } from "@/server/cardData";
import { shareInFlight } from "./inFlight";

const reading = new Map<string, Promise<CardDetails | undefined>>();
const CARD_DATA_TIMEOUT_MS = 6_000;

export function fetchCardData(
  card: string,
  doFetch: typeof fetch = fetch,
  timeoutMs = CARD_DATA_TIMEOUT_MS,
): Promise<CardDetails | undefined> {
  return shareInFlight(reading, card, async () => {
    try {
      const res = await doFetch(`/api/cards/${encodeURIComponent(card)}/data`, {
        cache: "no-cache",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res.ok ? ((await res.json()) as CardDetails) : undefined;
    } catch {
      return undefined;
    }
  });
}
