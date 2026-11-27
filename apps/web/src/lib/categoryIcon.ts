/**
 * The pack filter's category icons, drawn from the same geometry as the packs' centre objects (`packObject.ts`): the chip's
 * Poké Ball is the pack's Poké Ball, simplified. A 240 view like the objects, so a shape can be shared as is.
 *
 * Two tones that read at 16-18 px: the outline and details in `currentColor` (steel on a chip, ink on the chosen brass chip)
 * and one accent fill, the object's own colour.
 */
import {
  BALL_R,
  baseballSeams,
  OBJECT_CENTRE as C,
  circle,
  line,
  OBJECT_VIEW,
  poly,
  strawHatShapes,
  upperShell,
} from "./packObject";

export const ICON_VIEW = OBJECT_VIEW;
/** The outline's width in the 240 view: about 1.4 px at 18 px. */
export const ICON_STROKE = 15;

export type IconShape =
  | { d: string; kind: "accent"; colour: string }
  /** An accent fill with a shape cut out of it (even-odd), like the seal with its K. */
  | { d: string; kind: "accent-knock"; colour: string }
  | { d: string; kind: "accent-line"; colour: string }
  | { d: string; kind: "line" }
  | { d: string; kind: "solid" };

const R = BALL_R;
const polar = (r: number, deg: number, cx = C, cy = C): [number, number] => [
  cx + r * Math.cos((deg * Math.PI) / 180),
  cy - r * Math.sin((deg * Math.PI) / 180),
];

/** A ball's simplified face: the upper shell in its colour, the edge, the band split by the button, the button. */
function ballIcon(colour: string): IconShape[] {
  const b = 0.3 * R;
  return [
    { d: upperShell(), kind: "accent", colour },
    { d: circle(C, C, R), kind: "line" },
    {
      d: `${line([
        [C - R, C],
        [C - b, C],
      ])}${line([
        [C + b, C],
        [C + R, C],
      ])}`,
      kind: "line",
    },
    { d: circle(C, C, b), kind: "line" },
  ];
}

function hatIcon(): IconShape[] {
  const hat = strawHatShapes();
  return [
    { d: hat.ribbon, kind: "accent", colour: "#C8202D" },
    { d: hat.brim, kind: "line" },
    { d: hat.crown, kind: "line" },
  ];
}

function baseballIcon(): IconShape[] {
  const r = R * 1.05;
  const seams = baseballSeams(C, C, r);
  return [
    { d: circle(C, C, r), kind: "line" },
    { d: `${line(seams.left)}${line(seams.right)}`, kind: "accent-line", colour: "#D7262B" },
  ];
}

/** A star with `n` points, outer radius `ro`, inner `ri`, point up. */
const star = (cx: number, cy: number, ro: number, ri: number, n = 5) =>
  poly(Array.from({ length: n * 2 }, (_, i) => polar(i % 2 === 0 ? ro : ri, 90 + (i * 180) / n, cx, cy)));

function orbIcon(): IconShape[] {
  return [
    { d: circle(C, C, R), kind: "accent", colour: "#F08A24" },
    { d: circle(C, C, R), kind: "line" },
    { d: star(C, C + 0.04 * R, 0.46 * R, 0.19 * R), kind: "solid" },
  ];
}

/** A cut gem: a pointy-top hexagon, its table (a smaller hexagon) and the facet lines between them. */
function gemIcon(): IconShape[] {
  const outer = Array.from({ length: 6 }, (_, i) => polar(1.02 * R, 90 + i * 60));
  const inner = Array.from({ length: 6 }, (_, i) => polar(0.5 * R, 90 + i * 60));
  return [
    { d: poly(outer), kind: "accent", colour: "#8A63D2" },
    { d: poly(outer), kind: "line" },
    { d: poly(inner), kind: "line" },
    { d: outer.map((p, i) => line([p, inner[i] ?? p])).join(""), kind: "line" },
  ];
}

/** A rift crystal: a long shard, tilted, with its ridge and girdle. */
function crystalIcon(): IconShape[] {
  const tilt = (p: [number, number]): [number, number] => {
    const a = (-18 * Math.PI) / 180;
    const x = p[0] - C;
    const y = p[1] - C;
    return [C + x * Math.cos(a) - y * Math.sin(a), C + x * Math.sin(a) + y * Math.cos(a)];
  };
  const top: [number, number] = tilt([C, C - 1.08 * R]);
  const right: [number, number] = tilt([C + 0.48 * R, C - 0.18 * R]);
  const bottom: [number, number] = tilt([C, C + 1.08 * R]);
  const left: [number, number] = tilt([C - 0.48 * R, C - 0.18 * R]);
  const mid: [number, number] = tilt([C + 0.06 * R, C - 0.18 * R]);
  const shard = poly([top, right, bottom, left]);
  return [
    { d: shard, kind: "accent", colour: "#33B6A6" },
    { d: shard, kind: "line" },
    { d: `${line([left, mid, right])}${line([top, mid, bottom])}`, kind: "line" },
  ];
}

/** An American football: a lens of two arcs, laid at an angle, with its laces. */
function footballIcon(): IconShape[] {
  const a = 1.05 * R;
  const ends = [polar(a, 35), polar(a, 215)] as const;
  const k = 1.55 * R;
  const lens = `M${ends[0][0].toFixed(2)} ${ends[0][1].toFixed(2)}A${k.toFixed(2)} ${k.toFixed(2)} 0 0 1 ${ends[1][0].toFixed(2)} ${ends[1][1].toFixed(2)}A${k.toFixed(2)} ${k.toFixed(2)} 0 0 1 ${ends[0][0].toFixed(2)} ${ends[0][1].toFixed(2)}Z`;
  const lace = line([polar(0.42 * R, 35), polar(0.42 * R, 215)]);
  const ticks = [-0.3, -0.1, 0.1, 0.3]
    .map((u) => {
      const [x, y] = polar(u * R, 35);
      return line([polar(0.13 * R, 125, x, y), polar(0.13 * R, 305, x, y)]);
    })
    .join("");
  return [
    { d: lens, kind: "accent", colour: "#9A5632" },
    { d: lens, kind: "line" },
    { d: `${lace}${ticks}`, kind: "line" },
  ];
}

function basketballIcon(): IconShape[] {
  const side = (s: 1 | -1) =>
    `M${(C + s * 0.42 * R).toFixed(2)} ${(C - 0.9 * R).toFixed(2)}A${(1.05 * R).toFixed(2)} ${(1.05 * R).toFixed(2)} 0 0 ${s === 1 ? 1 : 0} ${(C + s * 0.42 * R).toFixed(2)} ${(C + 0.9 * R).toFixed(2)}`;
  return [
    { d: circle(C, C, R), kind: "accent", colour: "#E0782C" },
    { d: circle(C, C, R), kind: "line" },
    {
      d: `${line([
        [C, C - R],
        [C, C + R],
      ])}${line([
        [C - R, C],
        [C + R, C],
      ])}${side(-1)}${side(1)}`,
      kind: "line",
    },
  ];
}

function soccerIcon(): IconShape[] {
  const pent = Array.from({ length: 5 }, (_, i) => polar(0.36 * R, 90 + i * 72));
  return [
    { d: circle(C, C, R), kind: "line" },
    { d: poly(pent), kind: "solid" },
    { d: pent.map((p, i) => line([p, polar(R, 90 + i * 72)])).join(""), kind: "line" },
  ];
}

/** A small treasure chest: a box, a rounded lid, a lock. */
function chestIcon(): IconShape[] {
  const w = 1.0 * R;
  const top = C - 0.15 * R;
  const box = poly([
    [C - w, top],
    [C + w, top],
    [C + w, C + 0.8 * R],
    [C - w, C + 0.8 * R],
  ]);
  const lid = `M${C - w} ${top}V${(top - 0.25 * R).toFixed(2)}A${w} ${(0.5 * R).toFixed(2)} 0 0 1 ${C + w} ${(top - 0.25 * R).toFixed(2)}V${top}Z`;
  return [
    { d: box, kind: "accent", colour: "#B87B45" },
    { d: lid, kind: "accent", colour: "#B87B45" },
    { d: box, kind: "line" },
    { d: lid, kind: "line" },
    { d: circle(C, top + 0.12 * R, 0.17 * R), kind: "solid" },
  ];
}

/** Any other category: a card. */
export function CARD_ICON(): IconShape[] {
  const w = 0.7 * R;
  const h = 1.0 * R;
  const card = `M${C - w + 12} ${C - h}H${C + w - 12}A12 12 0 0 1 ${C + w} ${C - h + 12}V${C + h - 12}A12 12 0 0 1 ${C + w - 12} ${C + h}H${C - w + 12}A12 12 0 0 1 ${C - w} ${C + h - 12}V${C - h + 12}A12 12 0 0 1 ${C - w + 12} ${C - h}Z`;
  const art = poly([
    [C - 0.45 * R, C - 0.72 * R],
    [C + 0.45 * R, C - 0.72 * R],
    [C + 0.45 * R, C + 0.05 * R],
    [C - 0.45 * R, C + 0.05 * R],
  ]);
  return [
    { d: art, kind: "accent", colour: "#9DB1C6" },
    { d: card, kind: "line" },
  ];
}

const ICONS: Record<string, () => IconShape[]> = {
  pokemon: () => ballIcon("#D7262B"),
  onepiece: hatIcon,
  dragonball: orbIcon,
  lorcana: gemIcon,
  riftbound: crystalIcon,
  baseball: baseballIcon,
  football: footballIcon,
  basketball: basketballIcon,
  soccer: soccerIcon,
  mixed: chestIcon,
};

/** The icon for a chip id; a card for any category without its own. */
export const categoryIcon = (id: string): IconShape[] => (ICONS[id] ?? CARD_ICON)();

/** How much an icon is enlarged in its chip: a wide, flat object (the hat, the football) fills more of the 18 px square. */
export const ICON_ZOOM: Record<string, number> = { onepiece: 1.04, football: 1.1, riftbound: 1.05 };

/** The points a path passes through (an arc's end points, not its radii or flags), for checking an icon stays in view. */
export function pathPoints(d: string): [number, number][] {
  const points: [number, number][] = [];
  let last: [number, number] = [0, 0];
  for (const [, cmd, args] of d.matchAll(/([MLQAHVZ])([^MLQAHVZ]*)/g)) {
    const n = (args ?? "")
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === "A") for (let i = 0; i + 7 <= n.length; i += 7) points.push([n[i + 5] ?? 0, n[i + 6] ?? 0]);
    else if (cmd === "H") for (const x of n) points.push([x, last[1]]);
    else if (cmd === "V") for (const y of n) points.push([last[0], y]);
    else if (cmd !== "Z") for (let i = 0; i + 1 < n.length; i += 2) points.push([n[i] ?? 0, n[i + 1] ?? 0]);
    last = points.at(-1) ?? last;
  }
  return points;
}

/** Every chip id with its own icon. */
export const ICON_IDS: readonly string[] = Object.keys(ICONS);
