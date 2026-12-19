import { cardPath } from "./routes";

const KEY = "kasor:rip-landing";
/** A load this long after delivery is a later visit to the Card, not the rip's own move there. */
const FRESH_MS = 60_000;

type Kept<T> = { at: number; card: string; rip: T };

/**
 * Keeps a delivered rip in the tab until its reveal has played. The move to the Card's screen can become a full page
 * load (Next loads the page in full when the server runs a newer build or its answer fails), which ends the rip's layer.
 */
export function keepLandingRip<T>(storage: Storage, card: string, rip: T, now: number): void {
  try {
    storage.setItem(KEY, JSON.stringify({ at: now, card, rip } satisfies Kept<T>));
  } catch {
    // A tab that cannot store it lands as before, on the Card's screen.
  }
}

export function forgetLandingRip(storage: Storage): void {
  try {
    storage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

/** The rip to play once more on this load: only on its Card's screen, and only right after its delivery. */
export function takeLandingRip<T>(storage: Storage, pathname: string, now: number): T | undefined {
  let kept: Partial<Kept<T>> | null = null;
  try {
    kept = JSON.parse(storage.getItem(KEY) ?? "null");
  } catch {
    kept = null;
  }
  forgetLandingRip(storage);
  if (!kept || typeof kept.card !== "string" || typeof kept.at !== "number" || kept.rip === undefined) return;
  if (pathname !== cardPath(kept.card) || now < kept.at || now - kept.at > FRESH_MS) return;
  return kept.rip;
}
