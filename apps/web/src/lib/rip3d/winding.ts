import { flipMotion } from "./flip";
import { RING, ringAngle } from "./ring";
import type { Phase } from "./timeline";

/**
 * The ticker ribbon thrown round the slab: a loose coil of two turns that sweeps in, hugs the slab through the details with a
 * little life in it, and at the turn unwinds upward into the crown. Everything is in slab widths, relative to the slab's
 * centre (x across, y up, z toward the viewer), so the coil keeps to the slab's own scale.
 */
export const COIL = {
  turns: 2,
  /** The helix runs from this far above the slab's top to this far below its bottom, in slab heights. */
  topFrac: -0.23,
  spanH: 1.46,
  /** Where the coil passes in front of the slab, in slab heights from the top: low, and just under the label. Never at the emblem. */
  frontAt: [0.12, 0.85],
  radius: 0.62,
} as const;

const TAU = Math.PI * 2;
const ease = (x: number) => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * (3 - 2 * k);
};
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export type Winding = {
  /** How much of the ribbon has been thrown out, 0 to 1 (it sweeps in from its top end). */
  sweep: number;
  /** The coil's radius in slab widths. */
  radius: number;
  /** Extra turning while it settles, radians. */
  extraSpin: number;
  /** 0 a coil round the slab, 1 the crown on top of it; may pass 1 a little. */
  crown: number;
};

/** What the ribbon is doing: `beat` (0 to 1) is how hard a detail has just landed. */
export function windingAt(phase: Phase, t: number, beat = 0): Winding {
  switch (phase) {
    case "rise":
      return {
        sweep: ease((t - 0.03) / 0.66),
        radius: lerp(1.5, COIL.radius, ease(t)),
        extraSpin: lerp(2.6, 0, ease(t)),
        crown: 0,
      };
    case "details":
      return { sweep: 1, radius: COIL.radius * (1 - 0.06 * beat), extraSpin: 0, crown: 0 };
    case "flip":
      return { sweep: 1, radius: COIL.radius, extraSpin: 0, crown: flipMotion(t).crown };
    case "done":
      return { sweep: 1, radius: COIL.radius, extraSpin: 0, crown: 1 };
    default:
      return { sweep: 0, radius: COIL.radius, extraSpin: 0, crown: 0 };
  }
}

function rotate(x: number, y: number, z: number, tiltX: number, tiltZ: number): [number, number, number] {
  // The same order the Reveal's ring uses: turn about z, then about x.
  const x1 = x * Math.cos(tiltZ) - y * Math.sin(tiltZ);
  const y1 = x * Math.sin(tiltZ) + y * Math.cos(tiltZ);
  return [x1, y1 * Math.cos(tiltX) - z * Math.sin(tiltX), y1 * Math.sin(tiltX) + z * Math.cos(tiltX)];
}

/**
 * A point of the ribbon at `u` (0 at the top end, 1 at the bottom end), for slab proportions `h` (height over width), at time
 * `seconds`. The coil is slightly irregular and sways; the crown is the level ring the Reveal draws, turning on the shared clock.
 */
export function windingPoint(
  u: number,
  w: Winding,
  h: number,
  seconds: number,
  clockMs: number,
): [number, number, number] {
  const c = Math.max(0, Math.min(1.3, w.crown));
  // The ribbon lets go from its top end first, so the coil visibly unwinds upward.
  const local = Math.max(0, Math.min(1, c * 1.5 - 0.5 * u));
  const localOver = c > 1 ? 1 + (c - 1) * (1 - 0.5 * u) : local;

  const u1 = (COIL.frontAt[0] - COIL.topFrac) / COIL.spanH;
  const angle =
    TAU * COIL.turns * u -
    TAU * COIL.turns * u1 -
    w.extraSpin +
    0.3 * Math.sin(0.9 * seconds) +
    0.12 * Math.sin(2.3 * seconds + u * 5);
  const r = w.radius * (1 + 0.06 * Math.sin(TAU * 1.3 * u + 0.7 * seconds));
  const coil: [number, number, number] = [
    r * Math.sin(angle),
    (0.5 - (COIL.topFrac + COIL.spanH * u)) * h + 0.03 * Math.sin(TAU * 2.1 * u + 0.5 * seconds),
    r * Math.cos(angle),
  ];
  // The crown: the level ring the Reveal draws, centred above the slab's top, tilted as it is, turning on the shared clock.
  const ringAng = TAU * u - ringAngle(clockMs);
  const [rx, ry, rz] = rotate(
    RING.radius * Math.sin(ringAng),
    0,
    RING.radius * Math.cos(ringAng),
    RING.tiltX,
    RING.tiltZ,
  );
  const crownPoint: [number, number, number] = [rx, ry + (0.5 - RING.centreY) * h, rz];
  // The coil: tilted only a little, about the slab's centre.
  const [kx, ky, kz] = rotate(coil[0], coil[1], coil[2], 0.1, 0.12);
  return [
    lerp(kx, crownPoint[0], localOver),
    lerp(ky, crownPoint[1], localOver),
    lerp(kz, crownPoint[2], localOver),
  ];
}

/** The band's half height for a coil of this radius, so the lettering is never stretched. */
export const halfBand = (radius: number, aspect: number): number => (Math.PI * radius) / aspect;
