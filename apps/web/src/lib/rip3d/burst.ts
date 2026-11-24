import { POUCH } from "./pouch";
import { HOLD_AT_MS } from "./timeline";

type UV = { u: number; v: number };
export type FoilPanel = { edge: UV[]; centre: UV };

const impactMs = HOLD_AT_MS + 1;
const flightMs = 790;
export const SLAB_STARTS_MS = impactMs + flightMs + 200;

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

export function burstAt(ms: number) {
  const progress = Math.min(1, Math.max(0, (ms - impactMs) / flightMs));
  const fade = Math.min(1, Math.max(0, (progress - 0.45) / 0.55));
  return {
    started: ms >= impactMs,
    progress,
    opacity: 1 - fade * fade * (3 - 2 * fade),
    light: progress < 0.57 ? Math.sin((Math.PI * progress) / 0.57) ** 2 : 0,
  };
}

/** Offsets from the fragment's original position. A fast impulse gives way to drag and gravity. */
export function fragmentFlight(panel: FoilPanel, i: number, t: number) {
  const dx = panel.centre.u - 0.5;
  const dy = (panel.centre.v - 0.51) * POUCH.height;
  const length = Math.max(0.09, Math.hypot(dx, dy));
  const travel = (1 - Math.exp(-4 * t)) * (0.67 + 0.42 * ((i * 0.618) % 1));
  return {
    x: (dx / length) * travel,
    y: (dy / length) * travel - 0.6 * t * t,
    z: (0.22 + 0.9 * ((i * 0.753) % 1)) * travel,
    pitch: (i % 2 === 0 ? 1 : -1) * (1.5 + (i % 3)) * t,
    yaw: Math.sin(i * 2.1 + 1) * 3.6 * t,
    roll: dx * 2.2 * t,
  };
}
