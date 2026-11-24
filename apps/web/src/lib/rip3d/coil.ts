import { POUCH } from "./pouch";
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
  foldTo: 2720,
  openTo: 3300,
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

export const PACK_SCALE = 1.21;

export type CoilMotion = {
  grip: number;
  fold: number;
  yaw: number;
  depthScale: number;
  tiltX: number;
  span: number;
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
  const fold = smooth(1560, t.foldTo, elapsedMs) ** 1.65;
  const release = smooth(t.foldTo, t.openTo, elapsedMs);
  // The printed foil occupies 470 of the pack texture's 600 pixels, with transparent gutters on both sides.
  const halfPrint = PACK_SCALE * POUCH.width * (470 / 600) * 0.5;
  const wrappedRadius = halfPrint * (1.14 - 0.11 * tightening);
  const radius = lerp(lerp(1.35, wrappedRadius, coming), 0.59, release);
  const contact = smooth(t.appearFrom, t.appearTo, elapsedMs) * (1 - release);
  const turns = lerp(lerp(1.05, 2.3, tightening), 1, smooth(t.tightenTo, t.foldTo, elapsedMs));
  return {
    alpha: smooth(t.appearFrom, t.appearTo, elapsedMs),
    grip: tightening,
    fold,
    yaw: 0.32 * Math.sin(Math.PI * tightening) - 0.14 * tightening * (1 - fold),
    depthScale: 1 - 0.4 * contact,
    tiltX: RING.tiltX * (1 - 0.8 * fold * contact) + 0.19 * Math.sin(Math.PI * release),
    span: PACK_SCALE * POUCH.height * 0.84 * (1 - fold),
    radius,
    turns,
    crown: smooth(t.crownFrom, t.crownTo, elapsedMs),
  };
}

/** How fast the coil turns, radians a second: slow as it comes in, faster as it tightens and the pack is drawn up. */
export const coilSpin = (elapsedMs: number): number =>
  1.4 + 2.5 * smooth(800, 2200, elapsedMs) - 2.9 * smooth(2350, 3050, elapsedMs);

/** The ring's centre, as a fraction of the slab's height down from its top (negative: above it), and its radius in slab widths. */
export const crown = () => ({ centreY: RING.centreY, radius: RING.radius });

/** The slab sets off from below once the held beat is over. */
export const SLAB_STARTS_MS = 3300;
