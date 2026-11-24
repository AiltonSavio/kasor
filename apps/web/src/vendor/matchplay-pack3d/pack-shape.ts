/** The pack in its own space: 1 wide, centred on the origin, the front bulging toward +z. */
export const PACK_WIDTH = 1;
export const PACK_HEIGHT = 1.613;
/** Where the tear line crosses the pack, as a fraction of its height from the bottom. */
export const TEAR_V = 0.91;

const SEAL = 0.075;
const MAX_DEPTH = 0.085;
const PEEL_ANGLE = 1.05;
const PEEL_EDGE = 0.05;

/** How far the foil stands off the pack's middle plane at (u, v), both 0..1 from the bottom left. */
export function packDepth(u: number, v: number): number {
  if (v <= SEAL || v >= 1 - SEAL) return 0;
  const across = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * u - 1), 2.4)), 0.6);
  const along = Math.pow(Math.sin((Math.PI * (v - SEAL)) / (1 - 2 * SEAL)), 0.45);
  const crinkle = 1 + 0.07 * Math.sin(u * 23 + v * 17) * Math.sin(v * 31 - u * 11);
  return MAX_DEPTH * across * along * crinkle;
}

export interface Sheet {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  cols: number;
  rows: number;
}

/** One side of the pack between two heights, as a grid a mesh can be built from. */
export function buildSheet(options: {
  side: 'front' | 'back';
  vFrom: number;
  vTo: number;
  cols: number;
  rows: number;
}): Sheet {
  const { side, vFrom, vTo, cols, rows } = options;
  const facing = side === 'front' ? 1 : -1;
  const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
  const uvs = new Float32Array((cols + 1) * (rows + 1) * 2);
  const indices = new Uint16Array(cols * rows * 6);
  let p = 0;
  let t = 0;
  for (let row = 0; row <= rows; row++) {
    const v = vFrom + ((vTo - vFrom) * row) / rows;
    for (let col = 0; col <= cols; col++) {
      const u = col / cols;
      positions[p++] = (u - 0.5) * PACK_WIDTH;
      positions[p++] = (v - 0.5) * PACK_HEIGHT;
      positions[p++] = facing * packDepth(u, v);
      uvs[t++] = side === 'front' ? u : 1 - u;
      uvs[t++] = v;
    }
  }
  let i = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const a = row * (cols + 1) + col;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      const cell = side === 'front' ? [a, b, d, a, d, c] : [a, d, b, a, c, d];
      for (const index of cell) indices[i++] = index;
    }
  }
  return { positions, uvs, indices, cols, rows };
}

const smooth = (edge0: number, edge1: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return k * k * (3 - 2 * k);
};

/**
 * The strip above the tear line with the traced part (from..to across the pack) curled toward
 * the viewer, hinged on the tear line. Pass `out` to write into an existing array.
 */
export function peelStrip(
  strip: Sheet,
  from: number,
  to: number,
  out: Float32Array = new Float32Array(strip.positions.length),
): Float32Array {
  out.set(strip.positions);
  if (to <= from) return out;
  const tearY = (TEAR_V - 0.5) * PACK_HEIGHT;
  const stripHeight = (1 - TEAR_V) * PACK_HEIGHT;
  for (let i = 0; i < out.length; i += 3) {
    const u = out[i]! / PACK_WIDTH + 0.5;
    const lift = smooth(from - PEEL_EDGE, from, u) * (1 - smooth(to, to + PEEL_EDGE, u));
    const height = out[i + 1]! - tearY;
    if (lift === 0 || height <= 0) continue;
    const hingeZ = strip.positions[Math.round(u * strip.cols) * 3 + 2]!;
    const angle = PEEL_ANGLE * lift * (0.6 + (0.4 * height) / stripHeight);
    const depth = out[i + 2]! - hingeZ;
    out[i + 1] = tearY + height * Math.cos(angle) - depth * Math.sin(angle);
    out[i + 2] = hingeZ + height * Math.sin(angle) + depth * Math.cos(angle);
  }
  return out;
}
