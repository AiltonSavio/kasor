import { POUCH } from "./pouch";
import { HOLD_AT_MS } from "./timeline";

type UV = { u: number; v: number };
export type FoilPanel = { edge: UV[]; centre: UV };

const impactMs = HOLD_AT_MS + 1;

/** Junctions of the tears in the printed face, in texture space from the bottom left. */
const junctions = [
  [0, 0],
  [0.32, 0],
  [0.74, 0],
  [1, 0],
  [1, 0.32],
  [1, 0.67],
  [1, POUCH.tearV],
  [0.65, POUCH.tearV],
  [0.24, POUCH.tearV],
  [0, POUCH.tearV],
  [0, 0.64],
  [0, 0.25],
  [0.4, 0.32],
  [0.6, 0.37],
  [0.72, 0.56],
  [0.55, 0.72],
  [0.39, 0.58],
  [0.25, 0.46],
  [0.5, 0.51],
] as const;

const faces = [
  [0, 1, 12, 11],
  [1, 2, 13, 12],
  [2, 3, 4, 13],
  [4, 5, 14, 13],
  [5, 6, 7, 15, 14],
  [7, 8, 16, 15],
  [8, 9, 10, 16],
  [10, 11, 17, 16],
  [11, 12, 17],
  [12, 13, 14, 18],
  [14, 15, 16, 18],
  [16, 17, 12, 18],
];

/** Each shared cut has the same little kinks when traced in either direction. */
export function foilPanels(): FoilPanel[] {
  return faces.map((face) => {
    const edge: UV[] = [];
    let sumU = 0;
    let sumV = 0;
    for (const [i, index] of face.entries()) {
      const next = face[(i + 1) % face.length]!;
      const [u, v] = junctions[index]!;
      const [u2, v2] = junctions[next]!;
      sumU += u;
      sumV += v;
      const border = (u === u2 && (u === 0 || u === 1)) || (v === v2 && (v === 0 || v === POUCH.tearV));
      for (let k = 0; k < 4; k++) {
        const t = k / 4;
        const across =
          border || !k
            ? 0
            : 0.065 *
              Math.sin(
                (Math.min(index, next) * 7 + Math.max(index, next) * 3 + (index < next ? k : 4 - k)) * 2.1,
              ) *
              Math.sign(next - index);
        edge.push({ u: u + (u2 - u) * t - (v2 - v) * across, v: v + (v2 - v) * t + (u2 - u) * across });
      }
    }
    return { edge, centre: { u: sumU / face.length, v: sumV / face.length } };
  });
}

export const FLIGHT_MS = 1700;

export function burstAt(ms: number) {
  const progress = Math.min(1, Math.max(0, (ms - impactMs) / FLIGHT_MS));
  const fade = Math.min(1, Math.max(0, (progress - 0.78) / 0.2));
  return {
    started: ms >= impactMs,
    progress,
    opacity: 1 - fade,
    light: progress < 0.3 ? Math.sin((Math.PI * progress) / 0.3) ** 2 : 0,
  };
}

const unit = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** What each piece is doing at `t` (0 to 1 over the flight): its place, and the turns it has made about its own three axes. */
export type Flight = {
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  roll: number;
  /** How much the piece is still fluttering, 1 to 0. */
  flutter: number;
};

const GRAVITY = 3.6;
const DRAG = 1.9;

/**
 * Foil, not shards: a fast impulse outward and toward the viewer that drag takes away, gravity that pulls each piece down
 * and clear of the frame, and a spin of its own about its own axes, with a flutter that dies away as it falls. Positions
 * are offsets from the piece's printed place, in the pack's own units; angles in radians.
 */
export function fragmentFlight(panel: FoilPanel, i: number, t: number): Flight {
  const s = (t * FLIGHT_MS) / 1000;
  const dx = panel.centre.u - 0.5;
  const dy = (panel.centre.v - 0.51) * POUCH.height;
  const length = Math.max(0.09, Math.hypot(dx, dy));
  const speed = 2.1 + 1.9 * unit(i, 1);
  const out = (1 - Math.exp(-DRAG * s)) / DRAG;
  const gravityIn = Math.min(1, s / 0.35);
  const spin = (k: number) => (unit(i, k) < 0.5 ? -1 : 1) * (2.2 + 5.5 * unit(i, k + 10));
  const flutter = Math.exp(-1.1 * s);
  const wobble = flutter * 0.9 * Math.sin(8.5 * s + unit(i, 5) * 6.28);
  return {
    x: (dx / length) * speed * out + 0.25 * (unit(i, 6) - 0.5) * s,
    y: (dy / length) * speed * out - 0.5 * GRAVITY * gravityIn * s * s,
    z: (0.5 + 1.6 * unit(i, 2)) * out - 0.3 * s * s,
    pitch: spin(3) * s * (0.4 + 0.6 * flutter) + wobble,
    yaw: spin(4) * s * (0.4 + 0.6 * flutter),
    roll: spin(7) * s * 0.5 - wobble * 0.6,
    flutter,
  };
}
