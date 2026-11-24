import { RIBBON_BOX, RIBBON_HALF_WIDTH } from "@/lib/ribbonPath";

/** Where a point of the ribbon is, with the direction the band runs, in the Reveal's 400 x 140 box. */
export type RibbonPoint = { x: number; y: number; tx: number; ty: number };

type Cubic = [number, number][];
// The two cubic pieces of RIBBON_PATH (M44 124 C-6 104 8 44 124 30 C236 17 340 26 470 54).
const PIECES: Cubic[] = [
  [
    [44, 124],
    [-6, 104],
    [8, 44],
    [124, 30],
  ],
  [
    [124, 30],
    [236, 17],
    [340, 26],
    [470, 54],
  ],
];

function cubic(c: Cubic, t: number): { x: number; y: number; dx: number; dy: number } {
  const [a, b, d, e] = c as [[number, number], [number, number], [number, number], [number, number]];
  const m = 1 - t;
  const x = m ** 3 * a[0] + 3 * m * m * t * b[0] + 3 * m * t * t * d[0] + t ** 3 * e[0];
  const y = m ** 3 * a[1] + 3 * m * m * t * b[1] + 3 * m * t * t * d[1] + t ** 3 * e[1];
  const dx = 3 * m * m * (b[0] - a[0]) + 6 * m * t * (d[0] - b[0]) + 3 * t * t * (e[0] - d[0]);
  const dy = 3 * m * m * (b[1] - a[1]) + 6 * m * t * (d[1] - b[1]) + 3 * t * t * (e[1] - d[1]);
  return { x, y, dx, dy };
}

const DENSE = 240;

/** `n + 1` points along the ribbon at equal steps of arc length, so a texture laid along it is not stretched. */
export function ribbonSamples(n: number): RibbonPoint[] {
  const dense: { x: number; y: number; dx: number; dy: number; at: number }[] = [];
  let at = 0;
  for (const piece of PIECES) {
    for (let i = 0; i <= DENSE; i++) {
      const p = cubic(piece, i / DENSE);
      const last = dense[dense.length - 1];
      if (last && i === 0) continue;
      if (last) at += Math.hypot(p.x - last.x, p.y - last.y);
      dense.push({ ...p, at });
    }
  }
  const total = dense[dense.length - 1]?.at ?? 1;
  const out: RibbonPoint[] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const want = (total * i) / n;
    while (j < dense.length - 2 && (dense[j + 1]?.at ?? 0) < want) j++;
    const a = dense[j];
    const b = dense[j + 1];
    if (!a || !b) continue;
    const k = b.at === a.at ? 0 : (want - a.at) / (b.at - a.at);
    const x = a.x + (b.x - a.x) * k;
    const y = a.y + (b.y - a.y) * k;
    const len = Math.hypot(b.dx, b.dy) || 1;
    out.push({ x, y, tx: (a.dx + (b.dx - a.dx) * k) / len, ty: (a.dy + (b.dy - a.dy) * k) / len });
  }
  return out;
}

export type PixelRect = { left: number; top: number; width: number };

/** The ribbon's points and half width in screen pixels, as the Reveal's svg (placed at `rect`) draws them. */
export function ribbonOnScreen(rect: PixelRect, n: number): { points: RibbonPoint[]; halfWidth: number } {
  const scale = rect.width / RIBBON_BOX.width;
  return {
    points: ribbonSamples(n).map((p) => ({ ...p, x: rect.left + p.x * scale, y: rect.top + p.y * scale })),
    halfWidth: RIBBON_HALF_WIDTH * scale,
  };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeOut = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** When the ribbon's moves happen, in ms since the tear (the clock the sequence plays on, which holds without the Card). */
export const RIBBON_TIMES = {
  appearFrom: 250,
  appearTo: 1100,
  windFrom: 950,
  windTo: 3050,
  burstTo: 3800,
  flatFrom: 3500,
  flatTo: 5300,
};

export type RibbonMotion = {
  /** 0 not there, 1 fully there. */
  alpha: number;
  /** The coil's radius around the pack, in scene units. */
  radius: number;
  /** How many times the band goes round. */
  turns: number;
  /** 0 a coil round the pack, 1 flat exactly where the Reveal draws it. */
  flat: number;
  /** 0 in front of the slab's place, 1 pushed back behind it, so the unwinding band passes behind the rising slab. */
  behind: number;
};

/** The ribbon sweeps in, winds round the pack and tightens, opens out in the burst, then lies down where the Reveal draws it. */
export function ribbonMotion(elapsedMs: number): RibbonMotion {
  const t = RIBBON_TIMES;
  const coming = easeOut(smooth(t.appearFrom, t.appearTo, elapsedMs));
  const tightening = smooth(t.windFrom, t.windTo, elapsedMs);
  const opening = easeOut(smooth(t.windTo, t.burstTo, elapsedMs));
  const radius =
    elapsedMs < t.windFrom
      ? lerp(2.1, 1.15, coming)
      : elapsedMs < t.windTo
        ? lerp(1.15, 0.7, tightening)
        : lerp(0.7, 1.5, opening);
  return {
    alpha: smooth(t.appearFrom, t.appearTo, elapsedMs),
    radius,
    turns: lerp(1.2, 3.4, tightening),
    flat: smooth(t.flatFrom, t.flatTo, elapsedMs),
    behind: smooth(t.windTo + 200, t.burstTo + 400, elapsedMs),
  };
}

/** How fast the coil turns, in radians a second: slow as it comes in, faster as the light builds, fast through the burst. */
export const spinRate = (elapsedMs: number): number =>
  1.4 +
  8 * smooth(RIBBON_TIMES.windFrom, RIBBON_TIMES.windTo, elapsedMs) ** 2 +
  3 * smooth(RIBBON_TIMES.windTo, RIBBON_TIMES.burstTo, elapsedMs);
