import { cardPath } from "./routes";

const KEY = "kasor:rip-landing";
/** A load this long after delivery is a later visit to the Card, not the rip's own move there. */
const FRESH_MS = 60_000;

type Kept<T> = { at: number; card: string; rip: T };

function read<T>(): Partial<Kept<T>> | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

/**
 * Keeps a delivered rip in the tab until its reveal has played. The move to the Card's screen can become a full page
 * load (Next loads the page in full when the server runs a newer build or its answer fails), which ends the rip's layer.
 * A rip already kept for this Card keeps its time of delivery.
 */
export function keepLandingRip<T>(card: string, rip: T, now: number): void {
  const kept = read<T>();
  const at = kept?.card === card && typeof kept.at === "number" ? kept.at : now;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ at, card, rip } satisfies Kept<T>));
  } catch {}
}

export function forgetLandingRip(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

/** The rip to play on this load: only on its Card's screen, and only within a minute of its delivery. */
export function landingRip<T>(pathname: string, now: number): T | undefined {
  const kept = read<T>();
  if (!kept) return;
  const fresh = typeof kept.at === "number" && now >= kept.at && now - kept.at <= FRESH_MS;
  if (!fresh || typeof kept.card !== "string" || kept.rip === undefined) {
    forgetLandingRip();
    return;
  }
  if (pathname !== cardPath(kept.card)) return;
  return kept.rip;
}
