import { RING } from "./ring";

/**
 * The ticker ribbon's motion as one band that is a coil round the pack and ends as a single ring, the crown, round the top of
 * the slab: a helix whose turns go down to one and whose climb goes to nothing. Times are ms after the seal is torn, on the
 * clock the sequence plays on (which holds while the Card is awaited).
 */
export const COIL_TIMES = {
  appearFrom: 250,
  appearTo: 1050,
  tightenFrom: 800,
  tightenTo: 2200,
  openTo: 2900,
  crownFrom: 2800,
  crownTo: 3900,
} as const;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeOut = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export type CoilMotion = {
  /** 0 not there, 1 fully there. */
  alpha: number;
  /** The coil's radius round the pack, in scene units, while it is round the pack. */
  radius: number;
  /** How many times the band goes round: more as it tightens, one as the crown. */
  turns: number;
  /** 0 round the pack, 1 the crown round the slab's top. */
  crown: number;
};

export function coilMotion(elapsedMs: number): CoilMotion {
  const t = COIL_TIMES;
  const coming = easeOut(smooth(t.appearFrom, t.appearTo, elapsedMs));
  const tightening = smooth(t.tightenFrom, t.tightenTo, elapsedMs);
  const opening = easeOut(smooth(t.tightenTo, t.openTo, elapsedMs));
  const radius =
    elapsedMs < t.tightenFrom
      ? lerp(2.1, 1.15, coming)
      : elapsedMs < t.tightenTo
        ? lerp(1.15, 0.62, tightening)
        : lerp(0.62, 0.95, opening);
  const turns = lerp(1.4, 3.4, tightening) - 1.2 * opening;
  return {
    alpha: smooth(t.appearFrom, t.appearTo, elapsedMs),
    radius,
    turns,
    crown: smooth(t.crownFrom, t.crownTo, elapsedMs),
  };
}

/** How fast the coil turns, radians a second: slow as it comes in, faster as it tightens and the pack is drawn up. */
export const coilSpin = (elapsedMs: number): number =>
  1.4 +
  9 * smooth(COIL_TIMES.tightenFrom, COIL_TIMES.tightenTo, elapsedMs) ** 2 +
  2 * smooth(COIL_TIMES.tightenTo, COIL_TIMES.openTo, elapsedMs);

/** The ring's centre, as a fraction of the slab's height down from its top (negative: above it), and its radius in slab widths. */
export const crown = () => ({ centreY: RING.centreY, radius: RING.radius });

/** The pack is drawn up into the ribbon, spinning, and gone at the bloom: how much of it is left, 1 to 0. */
export const packLeft = (elapsedMs: number): number => 1 - smooth(1700, 2450, elapsedMs);

/** The pack's spin rate, radians a second: it speeds up as the ribbon tightens. */
export const packSpin = (elapsedMs: number): number => 0.5 + 12 * smooth(800, 2200, elapsedMs) ** 2;

/** The slab sets off from below once the held beat is over. */
export const SLAB_STARTS_MS = 3300;
