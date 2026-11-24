/** The pack's geometry as plain arrays: the foil's bulge, the sheet grid, and the sealed strip as it peels away. */
export const PACK = {
  width: 1,
  /** The art is 600 x 1000. */
  height: 1000 / 600,
  /** Where the tear line crosses the art, as a fraction of its height from the bottom. */
  tearV: 0.935,
  /** How far the middle of the foil stands off the pack's middle plane. */
  maxDepth: 0.11,
  /** The torn edge's tooth size. */
  jag: 0.014,
  crimp: 0.058,
} as const;

export const TEAR_Y = (PACK.tearV - 0.5) * PACK.height;

export type Sheet = {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  cols: number;
  rows: number;
  vFrom: number;
  vTo: number;
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};

/** How far the foil stands off the middle plane at (u, v), both 0 to 1 from the bottom left. */
export function bodyDepth(u: number, v: number): number {
  if (v <= PACK.crimp || u <= 0 || u >= 1) return 0;
  const top = PACK.tearV + 0.012;
  const across = Math.max(0, 1 - Math.abs(2 * u - 1) ** 2.4) ** 0.6;
  const along = Math.sin(Math.PI * clamp01((v - PACK.crimp) / (top - PACK.crimp))) ** 0.8;
  const crinkle = 1 + 0.06 * Math.sin(u * 23 + v * 17) * Math.sin(v * 31 - u * 11);
  return PACK.maxDepth * across * along * crinkle;
}

/** The torn edge's height, as a function of where along the pack it is, so body and strip agree to the pixel. */
export function jag(u: number): number {
  const tri = Math.abs(((u * 31.7) % 2) - 1) * 2 - 1;
  return PACK.jag * (0.6 * tri + 0.4 * Math.sin(u * 97 + 2));
}

/** A grid of the pack between two heights; `depth(u, v)` gives its stand-off, which is 0 for the flat seal. */
export function buildSheet(o: {
  vFrom: number;
  vTo: number;
  cols: number;
  rows: number;
  depth: (u: number, v: number) => number;
}): Sheet {
  const { vFrom, vTo, cols, rows, depth } = o;
  const n = (cols + 1) * (rows + 1);
  const positions = new Float32Array(n * 3);
  const uvs = new Float32Array(n * 2);
  const indices = new Uint16Array(cols * rows * 6);
  let p = 0;
  let t = 0;
  for (let r = 0; r <= rows; r++) {
    const v = vFrom + ((vTo - vFrom) * r) / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      positions[p++] = (u - 0.5) * PACK.width;
      positions[p++] = (v - 0.5) * PACK.height;
      positions[p++] = depth(u, v);
      uvs[t++] = u;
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
      indices.set([a, b, e, a, e, d], i);
      i += 6;
    }
  }
  return { positions, uvs, indices, cols, rows, vFrom, vTo };
}

export type TearState = { side: "left" | "right"; progress: number };

const PEEL_SPAN = 0.45;
const PEEL_ANGLE = 2.5;

/**
 * The sealed strip (the top seal above the tear line) as the Player tears it. The part behind the tear's front is free:
 * it curls toward the viewer like peeled tape, hinged where the tear has got to. `detach` (0 to 1) carries the whole
 * strip up and away once the tear is complete. Writes into `out` when given.
 */
export function curlStrip(
  strip: Sheet,
  tear: TearState,
  detach: number,
  out: Float32Array = new Float32Array(strip.positions.length),
): Float32Array {
  out.set(strip.positions);
  const { cols, rows } = strip;
  const f = tear.progress;
  if (f <= 0) return out;
  const away = tear.side === "left" ? -1 : 1;
  const s = (c: number) => (tear.side === "left" ? c / cols : 1 - c / cols);
  // Walk from the front toward the corner the tear began at, turning a little more at each column.
  const frontU = tear.side === "left" ? f : 1 - f;
  let x = (frontU - 0.5) * PACK.width;
  let z = 0;
  let prev = f;
  const lift = new Float32Array(cols + 1);
  const spin = new Float32Array(cols + 1);
  const px = new Float32Array(cols + 1);
  const pz = new Float32Array(cols + 1);
  const order: number[] = [];
  for (let c = 0; c <= cols; c++) if (s(c) < f) order.push(c);
  order.sort((a, b) => s(b) - s(a));
  for (const c of order) {
    const e = clamp01((f - s(c)) / PEEL_SPAN);
    const phi = (PEEL_ANGLE + detach * 2.2) * smooth(0, 1, e);
    const len = (prev - s(c)) * PACK.width;
    x += away * Math.cos(phi) * len;
    z += Math.sin(phi) * len;
    prev = s(c);
    px[c] = x;
    pz[c] = z;
    lift[c] = 0.16 * e * (1 + detach * 3);
    spin[c] = (0.9 + detach * 1.6) * e;
  }
  const carryY = detach * detach * 1.5;
  const carryZ = detach * 0.9;
  const carryX = away * -detach * 0.35;
  for (let c = 0; c <= cols; c++) {
    if (s(c) >= f) continue;
    for (let r = 0; r <= rows; r++) {
      const i = (r * (cols + 1) + c) * 3;
      const hy = (strip.positions[i + 1] ?? 0) - TEAR_Y;
      const tau = spin[c] ?? 0;
      out[i] = (px[c] ?? 0) + carryX;
      out[i + 1] = TEAR_Y + hy * Math.cos(tau) + (lift[c] ?? 0) + carryY;
      out[i + 2] = (pz[c] ?? 0) + hy * Math.sin(tau) + carryZ;
    }
  }
  return out;
}
