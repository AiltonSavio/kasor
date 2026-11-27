/**
 * Round 28: the franchise object engraved inside each pack's own oval, in the pack's ink, by code. The pouch keeps its
 * guilloche frame and band (`public/packs/oval/`, the oval emptied); this draws only what is inside it.
 *
 * Three styles, all one ink, all regular by construction (no noise, no randomness):
 * - "line": banknote-portrait hatching, parallel lines whose width follows the light, on a ruled background.
 * - "contour": lines that wrap the form (latitudes and longitudes on a ball, the hat's weave as rings) on a sunburst.
 * - "medal": the object in flat relief (solid ink, ruled mid tones, bare foil highlights, one outline) on a guilloche field.
 *
 * Every part of the object is a region: its lines are clipped to it and the parts drawn after it are cut out of it, so
 * nothing double-prints. The same layers draw the page's SVG and the 3D pack's canvas.
 */
import { packArtFor } from "./packArt";
import {
  BALL_R,
  BASEBALL_LAYOUT,
  OBJECT_CENTRE as C,
  hasCentre,
  OBJECT_VIEW,
  objectFor,
  type Part,
  type Shape,
  strawHatShapes,
  type Tone,
} from "./packObject";
import { sceneHero, scenePouch } from "./packScene";

export type EngraveStyle = "line" | "contour" | "medal";

/** One layer: shapes in the 240 view, clipped to `clip` (when set), with `knock` paths cut out of them. */
export type Layer = { clip?: string; knock: string[]; shapes: Shape[] };

/** The oval's interior in the 600 x 1000 art: a hair inside the frame's inner rule (`empty-oval.sh` empties the same). */
export const OVAL = { cx: 300, cy: 510, rx: 223, ry: 102.5 } as const;

/** Where the 240 view sits in the art: the object as tall as most of the oval. */
export const ENGRAVE_PLACE = { cx: 300, cy: 510, scale: 1.18 } as const;

/**
 * The finest line pitch, in view units. At 1.18 art units per view unit it is 6.5 art units: on a 390 phone the chosen pack
 * is about 150 CSS px wide for 600 art units, so 1.6 CSS px, 3.2 device px at 2x and 4.9 at 3x; never closer than that.
 */
export const PITCH = 5.5;

const f = (v: number) => Number(v.toFixed(2));
const pt = (x: number, y: number) => `${f(x)} ${f(y)}`;

/** The box a region's lines must cover: its sphere's bounds, or the whole view (its clip trims the rest). */
function boxOf(region: { sphere?: { cx: number; cy: number; r: number } }): [number, number, number, number] {
  const s = region.sphere;
  return s
    ? [s.cx - s.r - 4, s.cy - s.r - 4, s.cx + s.r + 4, s.cy + s.r + 4]
    : [0, 0, OBJECT_VIEW, OBJECT_VIEW];
}

/** Parallel lines at `deg` across a box, `pitch` apart on a grid fixed to the view, as `samples`-point polylines. */
function field(
  box: [number, number, number, number],
  deg: number,
  pitch: number,
  samples = 28,
): [number, number][][] {
  const [x0, y0, x1, y1] = box;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const half = Math.hypot(x1 - x0, y1 - y0) / 2;
  const a = (deg * Math.PI) / 180;
  const [ux, uy] = [Math.cos(a), Math.sin(a)];
  const [nx, ny] = [-uy, ux];
  const cn = cx * nx + cy * ny;
  const cu = cx * ux + cy * uy;
  const lines: [number, number][][] = [];
  for (let k = Math.floor((cn - half) / pitch); k <= Math.ceil((cn + half) / pitch); k++) {
    const line: [number, number][] = [];
    for (let i = 0; i <= samples; i++) {
      const t = cu - half + (2 * half * i) / samples;
      line.push([nx * k * pitch + ux * t, ny * k * pitch + uy * t]);
    }
    lines.push(line);
  }
  return lines;
}

const polyline = (pts: [number, number][]) => `M${pts.map(([x, y]) => pt(x, y)).join("L")}`;

/** A line widened by `width(x, y)` on both sides: a closed outline, so the width can follow the light. */
function swell(pts: [number, number][], width: (x: number, y: number) => number): string {
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i] ?? [0, 0];
    const [ax, ay] = pts[Math.max(0, i - 1)] ?? [x, y];
    const [bx, by] = pts[Math.min(pts.length - 1, i + 1)] ?? [x, y];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    const w = width(x, y) / 2;
    left.push([x + nx * w, y + ny * w]);
    right.push([x - nx * w, y - ny * w]);
  }
  return `${polyline([...left, ...right.reverse()])}Z`;
}

// ---- light ----------------------------------------------------------------------------------------------------------

const BASE: Record<Tone, number> = { dark: 1, mid: 0.42, light: 0.08 };
const LIGHT = (() => {
  const v = [-0.5, -0.62, 0.6];
  const n = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
  return v.map((c) => c / n) as [number, number, number];
})();

/** How dark a point is, 0 to 1: its part's tone, shaded as a sphere lit from the upper left when it lies on one. */
function toneAt(base: number, x: number, y: number, sphere?: { cx: number; cy: number; r: number }): number {
  let shade = 0.35 * ((x + y) / (2 * OBJECT_VIEW) - 0.35);
  if (sphere) {
    const nx = (x - sphere.cx) / sphere.r;
    const ny = (y - sphere.cy) / sphere.r;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const lambert = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    shade = 0.26 * (1 - lambert) - 0.08;
  }
  return Math.min(1, Math.max(0, base + shade));
}

// ---- the object's regions -------------------------------------------------------------------------------------------

type Region = {
  d: string;
  tone: Tone;
  /** The sphere it lies on, for shading and contours. */
  sphere?: { cx: number; cy: number; r: number };
  /** The direction of its lines when it is not on a sphere, in degrees. */
  deg: number;
  /** Rings that wrap it in the contour style, instead of straight lines. */
  rings?: (pitch: number) => string;
};

type Engraving = { regions: Region[]; lines: Part[]; silhouette: string[] };

/** A ball's latitudes (seen a little from above) and longitudes, front halves only. */
function sphereRings(cx: number, cy: number, r: number, pitch: number): string {
  const tilt = (16 * Math.PI) / 180;
  const out: string[] = [];
  const nLat = Math.max(3, Math.round((2 * r) / (pitch * 1.4)));
  for (let i = 1; i < nLat; i++) {
    const phi = -Math.PI / 2 + (Math.PI * i) / nLat;
    const rx = r * Math.cos(phi);
    const ry = rx * Math.sin(tilt);
    const y = cy + r * Math.sin(phi) * Math.cos(tilt);
    if (rx < 1) continue;
    out.push(`M${pt(cx - rx, y)}A${f(rx)} ${f(Math.max(ry, 0.01))} 0 0 0 ${pt(cx + rx, y)}`);
  }
  const nLon = Math.max(3, Math.round((Math.PI * r) / (pitch * 2.2)));
  for (let i = 1; i < nLon; i++) {
    const lam = -Math.PI / 2 + (Math.PI * i) / nLon;
    const rx = Math.abs(r * Math.sin(lam));
    if (rx < 1) {
      out.push(`M${pt(cx, cy - r)}L${pt(cx, cy + r)}`);
      continue;
    }
    out.push(`M${pt(cx, cy - r)}A${f(rx)} ${f(r)} 0 0 ${lam > 0 ? 1 : 0} ${pt(cx, cy + r)}`);
  }
  return out.join("");
}

function engravingFor(category: string | undefined, price: number): Engraving | undefined {
  const object = objectFor(category, price);
  if (!object) return undefined;
  const regions: Region[] = [];
  const lines: Part[] = [];
  if (category === "Pokémon") {
    const sphere = { cx: C, cy: C, r: BALL_R };
    for (const p of object.parts) {
      if (p.stroke) lines.push(p);
      else
        regions.push({
          d: p.d,
          tone: p.tone,
          sphere,
          deg: -24,
          rings: (pitch) => sphereRings(C, C, BALL_R, pitch),
        });
    }
  } else if (category === "One Piece") {
    const hat = strawHatShapes();
    const brimRings = (pitch: number) => {
      const out: string[] = [];
      for (let k = 0.32; k <= 1.32; k += pitch / 70) {
        out.push(
          `M${pt(C - k * BALL_R, hat.brimY)}A${f(k * BALL_R)} ${f(k * 0.272 * BALL_R)} 0 1 0 ${pt(C + k * BALL_R, hat.brimY)}A${f(k * BALL_R)} ${f(k * 0.272 * BALL_R)} 0 1 0 ${pt(C - k * BALL_R, hat.brimY)}`,
        );
      }
      return out.join("");
    };
    const crownRings = (pitch: number) => {
      const out: string[] = [];
      for (let y = hat.baseY - pitch; y > hat.baseY - hat.b; y -= pitch * 1.2) {
        const h = hat.baseY - y;
        const x = hat.a * Math.sqrt(Math.max(0, 1 - (h / hat.b) ** 2));
        out.push(`M${pt(C - x, y)}A${f(x)} ${f(0.18 * x)} 0 0 0 ${pt(C + x, y)}`);
      }
      return out.join("");
    };
    regions.push({ d: hat.brim, tone: "light", deg: -8, rings: brimRings });
    regions.push({ d: hat.crown, tone: "light", deg: -24, rings: crownRings });
    regions.push({ d: hat.ribbon, tone: "dark", deg: -24 });
  } else if (category === "Baseball") {
    const { bx, by, br, angle } = BASEBALL_LAYOUT;
    const deg = (angle * 180) / Math.PI;
    for (const p of object.parts) {
      if (p.stroke) lines.push(p);
      else if (p.colour === "#F4F1EA") {
        const sphere = { cx: bx, cy: by, r: br };
        regions.push({
          d: p.d,
          tone: "light",
          sphere,
          deg: -24,
          rings: (pitch) => sphereRings(bx, by, br, pitch),
        });
      } else regions.push({ d: p.d, tone: p.tone, deg });
    }
  } else return undefined;
  return { regions, lines, silhouette: object.silhouette };
}

// ---- the three styles -------------------------------------------------------------------------------------------------

/** The ruled or radiating background across the whole oval, in view units (the oval clips it in the art). */
const VIEW_SPAN: [number, number, number, number] = [-80, 25, OBJECT_VIEW + 80, OBJECT_VIEW - 25];

function background(style: EngraveStyle, ink: string, knock: string[]): Layer {
  if (style === "line") {
    const d = field(VIEW_SPAN, 0, PITCH, 2).map(polyline).join("");
    return { knock, shapes: [{ d, stroke: ink, width: 0.7, opacity: 0.9 }] };
  }
  if (style === "contour") {
    const rays: string[] = [];
    const n = 132;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      rays.push(
        polyline([
          [C + 70 * Math.cos(a), C + 70 * Math.sin(a)],
          [C + 260 * Math.cos(a), C + 260 * Math.sin(a)],
        ]),
      );
    }
    return { knock, shapes: [{ d: rays.join(""), stroke: ink, width: 0.75, opacity: 0.85 }] };
  }
  // medal: a guilloche field, two families of sine rows crossing in a regular net
  const rows: string[] = [];
  for (let y = VIEW_SPAN[1] - PITCH * 2; y <= VIEW_SPAN[3] + PITCH * 2; y += PITCH * 1.6) {
    for (const phase of [0, Math.PI]) {
      const pts: [number, number][] = [];
      for (let x = VIEW_SPAN[0]; x <= VIEW_SPAN[2]; x += 2.5) {
        pts.push([x, y + 3.2 * Math.sin((2 * Math.PI * x) / 34 + phase)]);
      }
      rows.push(polyline(pts));
    }
  }
  return { knock, shapes: [{ d: rows.join(""), stroke: ink, width: 0.65, opacity: 0.85 }] };
}

function regionLayer(style: EngraveStyle, region: Region, knock: string[], ink: string): Layer {
  const box = boxOf(region);
  const base = BASE[region.tone];
  if (style === "line") {
    const s = region.sphere;
    // on a ball the lines bow outward over its form (an engraver's curved hatching), never closer than the pitch at the edge
    const bow = (l: [number, number][]): [number, number][] =>
      s
        ? l.map(([x, y]) => {
            const d2 = ((x - s.cx) ** 2 + (y - s.cy) ** 2) / (s.r * s.r);
            const k = 0.1 * s.r * Math.sqrt(Math.max(0, 1 - d2));
            return [x, y - k];
          })
        : l;
    const lines = field(box, region.deg, PITCH).map(bow);
    const d = lines.map((l) => swell(l, (x, y) => 0.7 + 3.7 * toneAt(base, x, y, region.sphere))).join("");
    return { clip: region.d, knock, shapes: [{ d, fill: ink }] };
  }
  if (style === "contour") {
    if (region.tone === "dark") return { clip: region.d, knock, shapes: [{ d: region.d, fill: ink }] };
    const rings = region.rings ? region.rings(PITCH) : field(box, region.deg, PITCH).map(polyline).join("");
    return {
      clip: region.d,
      knock,
      shapes: [{ d: rings, stroke: ink, width: region.tone === "mid" ? 2.1 : 1 }],
    };
  }
  // medal: dark solid, mid ruled, light bare foil
  if (region.tone === "dark") return { clip: region.d, knock, shapes: [{ d: region.d, fill: ink }] };
  if (region.tone === "mid") {
    const d = field(box, 0, PITCH * 0.75, 2)
      .map(polyline)
      .join("");
    return { clip: region.d, knock, shapes: [{ d, stroke: ink, width: 2 }] };
  }
  return { clip: region.d, knock, shapes: [] };
}

/** The layers of a pack's engraving in a style, or none when its category has no object. */
export function engraveLayers(
  category: string | undefined,
  price: number,
  style: EngraveStyle,
  ink: string,
): Layer[] {
  const e = engravingFor(category, price);
  if (!e) return [];
  const layers: Layer[] = [background(style, ink, e.silhouette)];
  e.regions.forEach((region, i) => {
    const later = e.regions.slice(i + 1).map((r) => r.d);
    layers.push(regionLayer(style, region, later, ink));
  });
  const top: Shape[] = e.lines.map((p) => ({ d: p.d, stroke: ink, width: Math.max(1.4, p.stroke ?? 1) }));
  // one outline round the object: its edge, crisp, the same weight everywhere
  for (const d of e.silhouette) top.push({ d, stroke: ink, width: style === "medal" ? 2.2 : 1.4 });
  layers.push({ knock: [], shapes: top });
  return layers;
}

/** The engraving style from the build's setting: `NEXT_PUBLIC_PACK_ENGRAVE` = line | contour | medal. */
export function engraveStyle(setting = process.env.NEXT_PUBLIC_PACK_ENGRAVE): EngraveStyle | undefined {
  return setting === "line" || setting === "contour" || setting === "medal" ? setting : undefined;
}

/** Whether a pack is drawn with an engraved centre over its emptied oval in this build. */
export const hasEngraving = (category: string | undefined, price: number): boolean =>
  engraveStyle() !== undefined && sceneHero() === undefined && engravingFor(category, price) !== undefined;

/**
 * The pouch a pack is drawn on in this build: its baked scene (round 29), its oval emptied when an engraving fills it (round 28), the whole face blank
 * when a round 27 centre sits on it, else the production art.
 */
export function pouchFor(price: number, category: string | undefined): string | undefined {
  const src = packArtFor(price);
  if (!src) return undefined;
  const scene = scenePouch(src, price, category);
  if (scene) return scene;
  if (hasEngraving(category, price)) return src.replace("/packs/", "/packs/oval/");
  if (hasCentre(category, price)) return src.replace("/packs/", "/packs/blank/");
  return src;
}

/** The view-to-art transform. */
export const engraveTransform = () => ({
  x: ENGRAVE_PLACE.cx - (OBJECT_VIEW / 2) * ENGRAVE_PLACE.scale,
  y: ENGRAVE_PLACE.cy - (OBJECT_VIEW / 2) * ENGRAVE_PLACE.scale,
  scale: ENGRAVE_PLACE.scale,
});
