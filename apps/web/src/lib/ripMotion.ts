/** How long the pack's tear plays before the Card's screen, and the once-only flag that makes the slab rise there. */
export const TEAR_MS = 1300;

/** The tear is skipped (a short beat only) when the Player asks for reduced motion. */
export const tearDuration = (reducedMotion: boolean): number => (reducedMotion ? 150 : TEAR_MS);

const KEY = "card-margin:rip-rise";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Marks a Card as just ripped, so its screen plays the rise once. */
export function markRisen(store: Store, card: string): void {
  try {
    store.setItem(KEY, card);
  } catch {
    // storage blocked: the Card's screen simply shows without the rise
  }
}

/** True once for the Card that was just ripped; a reload or another Card gets false. */
export function takeRise(store: Store, card: string): boolean {
  try {
    if (store.getItem(KEY) !== card) return false;
    store.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

export type Foil = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  spin: number;
  angle: number;
  hue: number;
};

/** The foil pieces of the burst: deterministic from a seed, so a test can check their count and spread. */
export function foilPieces(count: number, width: number, seed = 7): Foil[] {
  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return Array.from({ length: count }, () => ({
    x: width * (0.2 + 0.6 * rand()),
    y: -20 - rand() * 120,
    vx: (rand() - 0.5) * 120,
    vy: 140 + rand() * 220,
    size: 6 + rand() * 9,
    spin: (rand() - 0.5) * 10,
    angle: rand() * Math.PI * 2,
    hue: 38 + rand() * 18,
  }));
}
