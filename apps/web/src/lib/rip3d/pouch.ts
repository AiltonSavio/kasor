export const POUCH = {
  cols: 28,
  width: 1,
  height: 1000 / 600,
  tearV: 0.935,
  maxDepth: 0.11,
  jag: 0.014,
  crimp: 0.058,
} as const;

export const PACK_FOIL = { left: 68 / 600, right: 530 / 600 } as const;

export const TEAR_Y = (POUCH.tearV - 0.5) * POUCH.height;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};

export function bodyDepth(u: number, v: number): number {
  if (v <= POUCH.crimp || u <= 0 || u >= 1) return 0;
  const top = POUCH.tearV + 0.012;
  const across = Math.max(0, 1 - Math.abs(2 * u - 1) ** 2.4) ** 0.6;
  const along = Math.sin(Math.PI * clamp01((v - POUCH.crimp) / (top - POUCH.crimp))) ** 0.8;
  const crinkle = 1 + 0.06 * Math.sin(u * 23 + v * 17) * Math.sin(v * 31 - u * 11);
  return POUCH.maxDepth * across * along * crinkle;
}

export function jag(u: number): number {
  const tri = Math.abs(((u * 31.7) % 2) - 1) * 2 - 1;
  return POUCH.jag * (0.6 * tri + 0.4 * Math.sin(u * 97 + 2));
}

export type Side = "left" | "right";

export type PouchState = {
  t: number;
  breathe: number;
  finger?: { u: number; v: number; press: number };
  side: Side;
  front: number;
  recoil: number;
};

export const restState = (t = 0): PouchState => ({
  t,
  breathe: 1,
  side: "left",
  front: 0,
  recoil: 0,
});

export const recoilAt = (sinceMs: number): number =>
  sinceMs <= 0 ? 0 : Math.exp(-sinceMs / 260) * Math.sin((sinceMs / 1000) * 17);

// Bend both layers together. Pinching them in opposite directions inverts
// the thin edges, where the pouch has almost no air between its sheets.
function dent(u: number, v: number, finger: PouchState["finger"]): number {
  if (!finger) return 0;
  const dx = (u - finger.u) / 0.22;
  const dy = (v - finger.v) / 0.16;
  return 0.05 * finger.press * Math.exp(-(dx * dx + dy * dy));
}

export function pouchVertex(
  u: number,
  v: number,
  sigma: 1 | -1,
  s: PouchState,
  out: Float32Array,
  at: number,
): void {
  const d0 = bodyDepth(u, v);
  const lens = d0 / POUCH.maxDepth;
  let x = (u - 0.5) * POUCH.width;
  let y = (v - 0.5) * POUCH.height;
  let z = sigma * d0;

  const breath = s.breathe * (0.07 * Math.sin(s.t * 1.6) + 0.025 * Math.sin(s.t * 2.9 + 1));
  z += sigma * d0 * breath;
  z += sigma * 0.012 * lens * Math.sin(u * 9 + v * 6 - s.t * 1.1) * s.breathe;

  const along = s.side === "left" ? u : 1 - u;
  const band = smooth(0.8, POUCH.tearV, v) ** 1.4;
  const behind = smooth(0, 0.2, s.front - along);
  const gap = (0.07 * behind + 0.05 * s.recoil * behind) * band;
  if (along > s.front && s.front > 0) z -= sigma * 0.014 * Math.exp(-(along - s.front) * 10) * band;
  z = sigma * Math.max(0, sigma * z) * (1 - smooth(0.91, POUCH.tearV, v));
  z += sigma * gap - dent(u, v, s.finger);
  x *= 1 - 0.05 * behind * band;
  y -= 0.03 * behind * band;

  if (v >= POUCH.tearV - 1e-6) y += jag(u);
  out[at] = x;
  out[at + 1] = y;
  out[at + 2] = z;
}

export type Grid = {
  cols: number;
  rows: number;
  vFrom: number;
  vTo: number;
  uvs: Float32Array;
  indices: Uint16Array;
};

export function buildGrid(cols: number, rows: number, vFrom: number, vTo: number, flip: boolean): Grid {
  const n = (cols + 1) * (rows + 1);
  const uvs = new Float32Array(n * 2);
  const indices = new Uint16Array(cols * rows * 6);
  let t = 0;
  for (let r = 0; r <= rows; r++) {
    const v = vFrom + ((vTo - vFrom) * r) / rows;
    for (let c = 0; c <= cols; c++) {
      uvs[t++] = flip ? 1 - c / cols : c / cols;
      uvs[t++] = v;
    }
  }
  let i = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const d = a + cols + 1;
      const e = d + 1;
      indices.set(flip ? [a, e, b, a, d, e] : [a, b, e, a, e, d], i);
      i += 6;
    }
  }
  return { cols, rows, vFrom, vTo, uvs, indices };
}

export function writeSheet(grid: Grid, sigma: 1 | -1, state: PouchState, out: Float32Array): void {
  let at = 0;
  for (let r = 0; r <= grid.rows; r++) {
    const v = grid.vFrom + ((grid.vTo - grid.vFrom) * r) / grid.rows;
    for (let c = 0; c <= grid.cols; c++) {
      pouchVertex(c / grid.cols, v, sigma, state, out, at);
      at += 3;
    }
  }
}

const PEEL_SPAN = 0.4;
const PEEL_ANGLE = 2.2;

export function stripPositions(
  cols: number,
  rows: number,
  side: Side,
  front: number,
  fall: number,
  out: Float32Array,
  finger?: PouchState["finger"],
): void {
  const stripV0 = POUCH.tearV;

  const sOf = (c: number) => (side === "left" ? c / cols : 1 - c / cols);
  const away = side === "left" ? -1 : 1;
  const free: { c: number; x: number; z: number; lift: number; spin: number }[] = [];
  const frontU = side === "left" ? front : 1 - front;
  let x = (frontU - 0.5) * POUCH.width;
  let z = 0;
  let prev = front;
  const order: number[] = [];
  for (let c = 0; c <= cols; c++) if (sOf(c) < front) order.push(c);
  order.sort((a, b) => sOf(b) - sOf(a));
  for (const c of order) {
    const e = clamp01((front - sOf(c)) / PEEL_SPAN);
    const phi = (PEEL_ANGLE + fall * 1.6) * smooth(0, 1, e);
    const len = (prev - sOf(c)) * POUCH.width;
    x += away * Math.cos(phi) * len;
    z += Math.sin(phi) * len;
    prev = sOf(c);
    free.push({ c, x, z, lift: 0.2 * e, spin: (0.8 + fall * 1.2) * e });
  }
  const byColumn = new Map(free.map((f) => [f.c, f]));
  for (let r = 0; r <= rows; r++) {
    const v = stripV0 + ((1 - stripV0) * r) / rows;
    for (let c = 0; c <= cols; c++) {
      const i = (r * (cols + 1) + c) * 3;
      const u = c / cols;
      const hy = (v - stripV0) * POUCH.height;
      const f = byColumn.get(c);
      if (!f) {
        out[i] = (u - 0.5) * POUCH.width;
        out[i + 1] = TEAR_Y + hy + (r === 0 ? jag(u) : 0);
        out[i + 2] = finger ? -dent(u, v, finger) : 0;
        continue;
      }
      const edge = hy + (r === 0 ? jag(u) : 0);
      const bend = dent(u, v, finger) * (1 - smooth(0, 0.18, front - sOf(c)));
      out[i] = f.x;
      out[i + 1] = TEAR_Y + edge * Math.cos(f.spin) + f.lift;
      out[i + 2] = f.z + edge * Math.sin(f.spin) - bend;
    }
  }
}

export function stripFall(sinceMs: number): {
  y: number;
  x: number;
  z: number;
  spin: number;
  opacity: number;
} {
  const t = Math.max(0, sinceMs) / 1000;
  return {
    y: -1.4 * t * t - 0.15 * t,
    x: 0.25 * t,
    z: 0.3 * t,
    spin: 2.4 * t,
    opacity: 1 - smooth(0.55, 1.1, t),
  };
}
