/**
 * The object at the centre of a pack, drawn as plain vector shapes (round 27): a ball for each Pokémon tier, a straw hat
 * for One Piece, a ball and bat for Baseball. One list of shapes per pack, in a 240 x 240 view, draws the same object in
 * the page (SVG paths over the pouch) and on the 3D pack's texture (canvas paths), the way the seal does.
 *
 * Two treatments: "enamel" (the object's own colours as flat fills, a brass outline, one highlight, one shadow, like a pin)
 * and "foil" (one ink, the parts told apart by tone, with a blind-emboss edge). Either may sit in a true guilloche ring.
 */
export const OBJECT_VIEW = 240;
const C = OBJECT_VIEW / 2;
/** The centre of the 240 view, shared with the filter's icons. */
export const OBJECT_CENTRE = C;

export type Shape = {
  d: string;
  fill?: string;
  stroke?: string;
  width?: number;
  opacity?: number;
  evenodd?: boolean;
};

export type Treatment = "enamel" | "foil";
export type CentreStyle = { treatment: Treatment; ring: boolean };

const f = (v: number) => Number(v.toFixed(2));
const pt = (x: number, y: number) => `${f(x)} ${f(y)}`;

/** A full circle as two arcs. */
export const circle = (cx: number, cy: number, r: number) =>
  `M${pt(cx - r, cy)}A${f(r)} ${f(r)} 0 1 0 ${pt(cx + r, cy)}A${f(r)} ${f(r)} 0 1 0 ${pt(cx - r, cy)}Z`;

/** A closed polygon through the points. */
export const poly = (points: [number, number][]) => `M${points.map(([x, y]) => pt(x, y)).join("L")}Z`;

/** An open polyline (for strokes). */
export const line = (points: [number, number][]) => `M${points.map(([x, y]) => pt(x, y)).join("L")}`;

// ---- the ball ------------------------------------------------------------------------------------------------------

const R = 80;
/** The ball's radius in the 240 view, shared with the filter's icons. */
export const BALL_R = R;
const BAND = 0.11 * R;
/** The y of the circle's edge at x, above the centre. */
const topY = (x: number) => C - Math.sqrt(Math.max(0, R * R - (x - C) * (x - C)));
const onCircle = (deg: number): [number, number] => [
  C + R * Math.cos((deg * Math.PI) / 180),
  C - R * Math.sin((deg * Math.PI) / 180),
];

/** The part of the circle above the band. */
export const upperShell = () => {
  const x = Math.sqrt(R * R - BAND * BAND);
  return `M${pt(C - x, C - BAND)}A${R} ${R} 0 0 1 ${pt(C + x, C - BAND)}Z`;
};
/** The part of the circle below the band. */
const lowerShell = () => {
  const x = Math.sqrt(R * R - BAND * BAND);
  return `M${pt(C + x, C + BAND)}A${R} ${R} 0 0 1 ${pt(C - x, C + BAND)}Z`;
};
/** The band across the middle, its ends on the circle. */
const band = () => {
  const x = Math.sqrt(R * R - BAND * BAND);
  return `M${pt(C - x, C - BAND)}L${pt(C + x, C - BAND)}A${R} ${R} 0 0 1 ${pt(C + x, C + BAND)}L${pt(C - x, C + BAND)}A${R} ${R} 0 0 1 ${pt(C - x, C - BAND)}Z`;
};
/** The Great Ball's slanted mark on one side of the upper shell (side -1 left, 1 right), from inside the shell out to the edge. */
const shellMark = (side: -1 | 1) => {
  const inner: [number, number][] = [
    [C + side * 0.55 * R, C - 0.33 * R],
    [C + side * 0.24 * R, C - 0.5 * R],
  ];
  const [a, b] = side === -1 ? [onCircle(142), onCircle(117)] : [onCircle(63), onCircle(38)];
  return side === -1
    ? `M${pt(...inner[0])}L${pt(a[0], a[1])}A${R} ${R} 0 0 1 ${pt(b[0], b[1])}L${pt(...inner[1])}Z`
    : `M${pt(...inner[1])}L${pt(a[0], a[1])}A${R} ${R} 0 0 1 ${pt(b[0], b[1])}L${pt(...inner[0])}Z`;
};
/** A vertical bar of the upper shell between x0 and x1, from the band line to the edge. */
const shellBar = (x0: number, x1: number) =>
  `M${pt(C + x0, C - BAND)}L${pt(C + x0, topY(C + x0))}A${R} ${R} 0 0 1 ${pt(C + x1, topY(C + x1))}L${pt(C + x1, C - BAND)}Z`;

export type Tone = "dark" | "mid" | "light";
export type Part = { d: string; colour: string; tone: Tone; stroke?: number; evenodd?: boolean };

const WHITE = "#F4F1EA";
const BLACK = "#1B1B1D";

function ball(top: string, marks: Part[], bandColour = BLACK): Part[] {
  return [
    { d: lowerShell(), colour: WHITE, tone: "light" },
    { d: upperShell(), colour: top, tone: "mid" },
    ...marks,
    { d: band(), colour: bandColour, tone: "dark" },
    { d: circle(C, C, 0.3 * R), colour: bandColour, tone: "dark" },
    { d: circle(C, C, 0.21 * R), colour: WHITE, tone: "light" },
    { d: circle(C, C, 0.12 * R), colour: "#D8D3C8", tone: "light", stroke: 0.025 * R },
  ];
}

/** The Master Ball's M, as a stroke. */
const masterM = (): Part => {
  const w = 0.5 * R;
  const h = 0.22 * R;
  const y = C - 0.6 * R;
  return {
    d: line([
      [C - w / 2, y + h / 2],
      [C - w / 2, y - h / 2],
      [C, y + h / 4],
      [C + w / 2, y - h / 2],
      [C + w / 2, y + h / 2],
    ]),
    colour: WHITE,
    tone: "light",
    stroke: 0.07 * R,
  };
};

const BALLS: Record<string, () => Part[]> = {
  poke: () => ball("#D7262B", []),
  great: () =>
    ball("#2563C9", [
      { d: shellMark(-1), colour: "#D7262B", tone: "dark" },
      { d: shellMark(1), colour: "#D7262B", tone: "dark" },
    ]),
  ultra: () =>
    ball(BLACK, [
      { d: shellBar(-0.62 * R, -0.36 * R), colour: "#F2C230", tone: "light" },
      { d: shellBar(0.36 * R, 0.62 * R), colour: "#F2C230", tone: "light" },
    ]),
  master: () =>
    ball("#6E3A9C", [
      { d: circle(C - 0.48 * R, C - 0.5 * R, 0.17 * R), colour: "#E2559F", tone: "light" },
      { d: circle(C + 0.48 * R, C - 0.5 * R, 0.17 * R), colour: "#E2559F", tone: "light" },
      masterM(),
    ]),
  /** The $1000 tier: a black ball banded and buttoned in gold. */
  grail: () =>
    ball(BLACK, [{ d: shellBar(-0.08 * R, 0.08 * R), colour: "#D9B45A", tone: "light" }], "#D9B45A"),
};

const ballSilhouette = () => [circle(C, C, R)];
/** A soft crescent of light at the top left of the ball, and one of shadow at the bottom right. */
const ballLight = () => {
  const r = 0.78 * R;
  return `M${pt(C - 0.62 * R, C - 0.42 * R)}A${f(r)} ${f(r)} 0 0 1 ${pt(C - 0.05 * R, C - 0.9 * R)}A${f(R * 0.95)} ${f(R * 0.95)} 0 0 0 ${pt(C - 0.62 * R, C - 0.42 * R)}Z`;
};
const ballShade = () =>
  `M${pt(C + 0.98 * R, C + 0.2 * R)}A${R} ${R} 0 0 1 ${pt(C - 0.2 * R, C + 0.98 * R)}A${f(R * 1.1)} ${f(R * 1.1)} 0 0 0 ${pt(C + 0.98 * R, C + 0.2 * R)}Z`;

// ---- the straw hat -------------------------------------------------------------------------------------------------

/** The straw hat's three shapes: the brim, the crown and the ribbon round the crown. */
export function strawHatShapes() {
  const brimY = C + 0.32 * R;
  const brim = `M${pt(C - 1.32 * R, brimY)}A${f(1.32 * R)} ${f(0.36 * R)} 0 1 0 ${pt(C + 1.32 * R, brimY)}A${f(1.32 * R)} ${f(0.36 * R)} 0 1 0 ${pt(C - 1.32 * R, brimY)}Z`;
  const a = 0.66 * R;
  const b = 0.78 * R;
  const baseY = brimY - 0.04 * R;
  const crown = `M${pt(C - a, baseY)}A${f(a)} ${f(b)} 0 0 1 ${pt(C + a, baseY)}Z`;
  const h = 0.2 * R;
  const xAt = a * Math.sqrt(1 - (h / b) ** 2);
  const ribbon = `M${pt(C - a, baseY)}A${f(a)} ${f(b)} 0 0 1 ${pt(C - xAt, baseY - h)}L${pt(C + xAt, baseY - h)}A${f(a)} ${f(b)} 0 0 1 ${pt(C + a, baseY)}Z`;
  return { brim, crown, ribbon, brimY, baseY, a, b };
}

function strawHat(): { parts: Part[]; silhouette: string[]; light: string; shade: string } {
  const { brim, crown, ribbon, brimY, baseY, a, b } = strawHatShapes();
  const weave: Part[] = [0.55, 0.85, 1.12].map((k) => ({
    d: `M${pt(C - k * R, brimY + 0.02 * R)}A${f(k * R)} ${f(k * 0.28 * R)} 0 0 0 ${pt(C + k * R, brimY + 0.02 * R)}`,
    colour: "#B98E2E",
    tone: "mid",
    stroke: 0.025 * R,
  }));
  const crownWeave: Part[] = [0.35, 0.58].map((k) => ({
    d: `M${pt(C - a * Math.sqrt(1 - (k * 0.78) ** 2), baseY - k * b * 0.78)}L${pt(C + a * Math.sqrt(1 - (k * 0.78) ** 2), baseY - k * b * 0.78)}`,
    colour: "#B98E2E",
    tone: "mid",
    stroke: 0.025 * R,
  }));
  return {
    parts: [
      { d: brim, colour: "#E9C463", tone: "light" },
      ...weave,
      { d: crown, colour: "#EFCD6E", tone: "light" },
      ...crownWeave,
      { d: ribbon, colour: "#C8202D", tone: "dark" },
    ],
    silhouette: [brim, crown],
    light: `M${pt(C - 0.45 * R, baseY - 0.4 * R)}A${f(0.5 * R)} ${f(0.6 * R)} 0 0 1 ${pt(C + 0.05 * R, baseY - 0.74 * R)}A${f(0.62 * R)} ${f(0.72 * R)} 0 0 0 ${pt(C - 0.45 * R, baseY - 0.4 * R)}Z`,
    shade: `M${pt(C - 1.2 * R, brimY + 0.12 * R)}A${f(1.32 * R)} ${f(0.36 * R)} 0 0 0 ${pt(C + 1.2 * R, brimY + 0.12 * R)}A${f(1.3 * R)} ${f(0.26 * R)} 0 0 1 ${pt(C - 1.2 * R, brimY + 0.12 * R)}Z`,
  };
}

/** A baseball's two seams, as points: arcs of circles beside the ball, curving in. */
export function baseballSeams(bx: number, by: number, br: number) {
  const seam = (side: 1 | -1) => {
    const cx = bx + side * 1.45 * br;
    const rr = 1.08 * br;
    const pts: [number, number][] = [];
    for (let i = 0; i <= 20; i++) {
      const t = Math.PI + (side === 1 ? 0 : Math.PI) + (-0.62 + (i / 20) * 1.24);
      pts.push([cx + rr * Math.cos(t), by + rr * Math.sin(t)]);
    }
    return pts;
  };
  return { left: seam(1), right: seam(-1) };
}

// ---- the baseball and bat ------------------------------------------------------------------------------------------

/** Where the baseball and bat sit: the bat from its knob at (ox, oy), `len` long at `angle`; the ball at (bx, by), radius br. */
export const BASEBALL_LAYOUT = {
  len: 2.3 * R,
  angle: (-38 * Math.PI) / 180,
  ox: C - 0.95 * R,
  oy: C + 0.95 * R,
  bx: C + 0.42 * R,
  by: C + 0.36 * R,
  br: 0.62 * R,
} as const;

function baseballAndBat(): { parts: Part[]; silhouette: string[]; light: string; shade: string } {
  // the bat, drawn along the x axis from its knob (0) to its end (1), then laid at an angle across the view
  const { len, angle, ox, oy } = BASEBALL_LAYOUT;
  const place = (u: number, v: number): [number, number] => [
    ox + u * len * Math.cos(angle) - v * len * Math.sin(angle),
    oy + u * len * Math.sin(angle) + v * len * Math.cos(angle),
  ];
  const half = (u: number) => (u < 0.42 ? 0.03 : 0.03 + (Math.min(u, 0.93) - 0.42) * 0.12);
  const us = Array.from({ length: 24 }, (_, i) => 0.03 + (i / 23) * 0.94);
  const endR = half(0.97);
  const tip = Array.from({ length: 9 }, (_, i) => {
    const t = -Math.PI / 2 + (i / 8) * Math.PI;
    return place(0.97 + endR * Math.cos(t) * 0.6, endR * Math.sin(t));
  });
  const bat = poly([
    ...us.map((u) => place(u, -half(u))),
    ...tip,
    ...[...us].reverse().map((u) => place(u, half(u))),
  ]);
  const [kx, ky] = place(0.015, 0);
  const knob = circle(kx, ky, 0.045 * len);
  // the ball, at the lower right, in front of the bat
  const { bx, by, br } = BASEBALL_LAYOUT;

  const stitches = (pts: [number, number][], side: 1 | -1): Part[] =>
    pts
      .filter((_, i) => i % 2 === 1 && i > 1 && i < 19)
      .map(([x, y]) => {
        const dx = (x - (bx + side * 1.45 * br)) / (1.08 * br);
        const dy = (y - by) / (1.08 * br);
        const s = 0.14 * br;
        return {
          d: line([
            [x - dy * s - dx * s * 0.5, y + dx * s - dy * s * 0.5],
            [x + dy * s - dx * s * 0.5, y - dx * s - dy * s * 0.5],
          ]),
          colour: "#C8202D",
          tone: "dark" as const,
          stroke: 0.035 * br,
        };
      });
  const { left, right } = baseballSeams(bx, by, br);
  const ballPath = circle(bx, by, br);
  return {
    parts: [
      { d: bat, colour: "#C98A4B", tone: "mid" },
      { d: knob, colour: "#A86E36", tone: "dark" },
      { d: ballPath, colour: WHITE, tone: "light" },
      { d: line(left), colour: "#C8202D", tone: "dark", stroke: 0.035 * br },
      { d: line(right), colour: "#C8202D", tone: "dark", stroke: 0.035 * br },
      ...stitches(left, 1),
      ...stitches(right, -1),
    ],
    silhouette: [bat, knob, ballPath],
    light: `M${pt(bx - 0.62 * br, by - 0.42 * br)}A${f(0.78 * br)} ${f(0.78 * br)} 0 0 1 ${pt(bx - 0.05 * br, by - 0.9 * br)}A${f(0.95 * br)} ${f(0.95 * br)} 0 0 0 ${pt(bx - 0.62 * br, by - 0.42 * br)}Z`,
    shade: `M${pt(bx + 0.98 * br, by + 0.2 * br)}A${f(br)} ${f(br)} 0 0 1 ${pt(bx - 0.2 * br, by + 0.98 * br)}A${f(1.1 * br)} ${f(1.1 * br)} 0 0 0 ${pt(bx + 0.98 * br, by + 0.2 * br)}Z`,
  };
}

// ---- which object a pack gets ----------------------------------------------------------------------------------------

export type ObjectDef = { parts: Part[]; silhouette: string[]; light: string; shade: string };

/** The Pokémon ball for a price: each tier its own ball, a price between tiers takes the one below. */
export function pokemonBall(price: number): keyof typeof BALLS {
  if (price >= 1000) return "grail";
  if (price >= 250) return "master";
  if (price >= 100) return "ultra";
  if (price >= 50) return "great";
  return "poke";
}

export function objectFor(category: string | undefined, price: number): ObjectDef | undefined {
  if (category === "Pokémon") {
    const parts = BALLS[pokemonBall(price)]?.() ?? [];
    return { parts, silhouette: ballSilhouette(), light: ballLight(), shade: ballShade() };
  }
  if (category === "One Piece") return strawHat();
  if (category === "Baseball") return baseballAndBat();
  return undefined;
}

// ---- the guilloche ring --------------------------------------------------------------------------------------------

/**
 * A true guilloche rosette: `copies` closed curves r(t) = mid + a·sin(lobes·t + phase) + b·sin(3·lobes·t + phase), each turned by an even
 * share of one lobe, so the strands weave into a regular net. Periodic by construction.
 */
export function guilloche(mid = 100, a = 6, b = 1.6, lobes = 30, copies = 6, samples = 600): string[] {
  const paths: string[] = [];
  for (let k = 0; k < copies; k++) {
    const phase = (k / copies) * Math.PI * 2;
    const points: [number, number][] = [];
    for (let i = 0; i < samples; i++) {
      const t = (i / samples) * Math.PI * 2;
      const r = mid + a * Math.sin(lobes * t + phase) + b * Math.sin(3 * lobes * t + phase);
      points.push([C + r * Math.cos(t), C + r * Math.sin(t)]);
    }
    paths.push(poly(points));
  }
  return paths;
}

// ---- the treatments ------------------------------------------------------------------------------------------------

const BRASS = "#C9A55C";
/** How far each tone moves from the ink: toward white for a dark ink, toward black for a light one. Opaque, so parts stay apart. */
const TONE_MIX: Record<Tone, number> = { dark: 0, mid: 0.3, light: 0.62 };

/** The ink at a tone, as an opaque hex colour. */
export function inkTone(ink: string, tone: Tone): string {
  const n = Number.parseInt(ink.replace("#", ""), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const rgb = [r, g, b];
  const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
  const target = light ? 0 : 255;
  const m = TONE_MIX[tone];
  return `#${rgb
    .map((c) =>
      Math.round(c + (target - c) * m)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * The shapes for a pack's centre object in a treatment, in draw order, in the 240 view; none when the pack's category has
 * no object. `ink` is the pack's own ink (the foil treatment and the ring use it).
 */
export function centreShapes(
  category: string | undefined,
  price: number,
  style: CentreStyle,
  ink: string,
): Shape[] {
  const object = objectFor(category, price);
  if (!object) return [];
  const shapes: Shape[] = [];
  if (style.ring) {
    for (const d of guilloche()) shapes.push({ d, stroke: ink, width: 0.55, opacity: 0.55 });
  }
  const asShape = (p: Part, colour: string, opacity = 1): Shape =>
    p.stroke
      ? { d: p.d, stroke: colour, width: p.stroke, opacity }
      : { d: p.d, fill: colour, opacity, evenodd: p.evenodd };
  if (style.treatment === "enamel") {
    // a pin on the foil: a soft shadow under it, the colours, one highlight, one shade, a brass rim
    // the rim is drawn wide under the fills, so half of it shows as a brass edge and a part in front covers the rim behind it
    for (const d of object.silhouette) shapes.push({ d: offset(d, 2.5, 3.5), fill: "#000", opacity: 0.28 });
    for (const d of object.silhouette) shapes.push({ d, stroke: BRASS, width: 6 });
    for (const p of object.parts) shapes.push(asShape(p, p.colour));
    shapes.push({ d: object.shade, fill: "#000", opacity: 0.16 });
    shapes.push({ d: object.light, fill: "#fff", opacity: 0.32 });
  } else {
    // one ink: the parts by tone, then the edge pressed into the foil (light above left, dark below right)
    for (const d of object.silhouette)
      shapes.push({ d: offset(d, -1.2, -1.2), stroke: "#fff", width: 1.6, opacity: 0.35 });
    for (const d of object.silhouette)
      shapes.push({ d: offset(d, 1.2, 1.2), stroke: "#000", width: 1.6, opacity: 0.3 });
    for (const p of object.parts) shapes.push(asShape(p, inkTone(ink, p.tone)));
  }
  return shapes;
}

/** A path moved by (dx, dy): every absolute coordinate pair shifted; arc radii, flags and rotation kept. */
export function offset(d: string, dx: number, dy: number): string {
  return d.replace(/([MLA])([^MLAZ]*)/g, (_, cmd: string, args: string) => {
    const n = args
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === "A") {
      const out: number[] = [];
      for (let i = 0; i + 7 <= n.length; i += 7) {
        out.push(
          n[i] ?? 0,
          n[i + 1] ?? 0,
          n[i + 2] ?? 0,
          n[i + 3] ?? 0,
          n[i + 4] ?? 0,
          f((n[i + 5] ?? 0) + dx),
          f((n[i + 6] ?? 0) + dy),
        );
      }
      return `A${out.join(" ")}`;
    }
    const out = n.map((v, i) => f(v + (i % 2 === 0 ? dx : dy)));
    return `${cmd}${out.join(" ")}`;
  });
}

/** Whether a pack draws a centre object over a blank pouch in this build. */
export const hasCentre = (category: string | undefined, price: number): boolean =>
  centreStyle() !== undefined && objectFor(category, price) !== undefined;

/** Where the 240 view sits on the pack's 600 x 1000 art: centred between the calm zones. */
export const PACK_CENTRE = { cx: 300, cy: 515, size: 400 } as const;

/** The centre style from the build's setting, or none: `NEXT_PUBLIC_PACK_CENTRE` = enamel | foil | enamel-ring | foil-ring. */
export function centreStyle(setting = process.env.NEXT_PUBLIC_PACK_CENTRE): CentreStyle | undefined {
  if (!setting) return undefined;
  const [treatment, ring] = setting.split("-");
  if (treatment !== "enamel" && treatment !== "foil") return undefined;
  return { treatment, ring: ring === "ring" };
}
