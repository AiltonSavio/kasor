import { halfBandUnits } from "./bandUnits";
import { RING, ringAngle } from "./ring";

export const COIL = {
  turns: 2,
  topFrac: -0.23,
  spanH: 1.46,
  frontAt: [0.12, 0.85],
  radius: 0.62,
} as const;

export const LEAD = 0.3;
const FLOW_LAPS_PER_S = RING.speed / (Math.PI * 2);
const RELEASE_SPREAD = 0.5;

const TAU = Math.PI * 2;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeInOutCubic = (x: number) => {
  const k = clamp01(x);
  return k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
};
const easeOutBack = (x: number, c = 1.1) => {
  const k = clamp01(x) - 1;
  return 1 + (c + 1) * k ** 3 + c * k ** 2;
};
const smoother = (x: number) => {
  const k = clamp01(x);
  return k * k * k * (k * (k * 6 - 15) + 10);
};
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export type Marks = { flipStartMs: number; doneStartMs: number };
export const WRAP_START_MS = 3000;
export const WRAP_MS = 2100;
const RELEASE_LEAD_MS = 900;
const RELEASE_END_AFTER_FLIP_MS = 520;

export type Winding = {
  head: number;
  tail: number;
  release: number;
  settle: number;
  flow: number;
};

export function windingAt(e: number, marks: Marks): Winding {
  const wrap = easeInOutCubic((e - WRAP_START_MS) / WRAP_MS);
  const head = e < WRAP_START_MS ? -LEAD : lerp(-LEAD, 1, wrap);
  const tail = -LEAD * (1 - smoother((head + LEAD * 0.3) / 1.05));
  const rs = marks.flipStartMs - RELEASE_LEAD_MS;
  const re = marks.flipStartMs + RELEASE_END_AFTER_FLIP_MS;
  const release = e >= re ? 1 : easeInOutCubic((e - rs) / (re - rs));
  const settle = e >= marks.doneStartMs ? 1 : easeOutBack((e - (marks.flipStartMs + 300)) / 900);
  const flowEnd = Math.min(e, rs);
  return {
    head,
    tail,
    release,
    settle,
    flow: e < WRAP_START_MS ? 0 : (FLOW_LAPS_PER_S * (flowEnd - WRAP_START_MS)) / 1000,
  };
}

function rotate(x: number, y: number, z: number, tiltX: number, tiltZ: number): [number, number, number] {
  const x1 = x * Math.cos(tiltZ) - y * Math.sin(tiltZ);
  const y1 = x * Math.sin(tiltZ) + y * Math.cos(tiltZ);
  return [x1, y1 * Math.cos(tiltX) - z * Math.sin(tiltX), y1 * Math.sin(tiltX) + z * Math.cos(tiltX)];
}

export const departed = (u: number, release: number): number =>
  smoother((release * (1 + RELEASE_SPREAD) - u) / RELEASE_SPREAD);

function coilPoint(u: number, h: number): [number, number, number] {
  const u1 = (COIL.frontAt[0] - COIL.topFrac) / COIL.spanH;
  const angle = TAU * COIL.turns * (u - u1);
  const away = u < 0 ? (-u / LEAD) ** 1.4 : 0;
  const r = COIL.radius * (1 + 1.3 * away);
  const y = (0.5 - (COIL.topFrac + COIL.spanH * u)) * h + (u < 0 ? 0.4 * away * h : 0);
  const [x, yy, z] = rotate(r * Math.sin(angle), y, r * Math.cos(angle), 0.1, 0.12);
  return [x, yy, z];
}

function crownPoint(u: number, h: number, settle: number, clockMs: number): [number, number, number] {
  const ang = TAU * u - ringAngle(clockMs);
  const [x, y, z] = rotate(
    RING.radius * Math.sin(ang),
    0,
    RING.radius * Math.cos(ang),
    RING.tiltX,
    RING.tiltZ,
  );
  return [x, y + (0.5 - RING.centreY) * h + (settle - 1) * 0.12 * h, z];
}

export function windingPoint(u: number, w: Winding, h: number, clockMs: number): [number, number, number] {
  const b = departed(u, w.release);
  const c = coilPoint(u, h);
  if (b <= 0) return c;
  const k = crownPoint(u, h, w.settle, clockMs);
  const lift = Math.sin(Math.PI * Math.min(1, b));
  const out = Math.hypot(c[0], c[2]) || 1;
  const bulge = 0.2 * lift;
  return [
    lerp(c[0], k[0], b) + (c[0] / out) * bulge,
    lerp(c[1], k[1], b) + 0.12 * h * lift,
    lerp(c[2], k[2], b) + (c[2] / out) * bulge,
  ];
}

export type Vertices = { points: [number, number, number][]; uv: number[]; half: number[] };

export function ribbonVerts(w: Winding, h: number, clockMs: number, aspect: number, n: number): Vertices {
  const points: Vertices["points"] = [];
  const uv: number[] = [];
  const half: number[] = [];
  let cumulative = w.tail * COIL.turns;
  const span = w.head - w.tail;
  for (let i = 0; i <= n; i++) {
    const u = w.tail + (span * i) / n;
    const b = departed(Math.max(0, u), w.release);
    if (i > 0) cumulative += (lerp(COIL.turns, 1, b) * span) / n;
    points.push(windingPoint(u, w, h, clockMs));
    uv.push(cumulative - w.flow * (1 - b));
    half.push(halfBandUnits(lerp(COIL.radius, RING.radius, b), aspect));
  }
  return { points, uv, half };
}
