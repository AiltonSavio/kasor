import { project, type Rect, type Viewport, visibleHeight } from "./handover";
import { POUCH } from "./pouch";

/**
 * Where the 3D pack rests in the scene: its centre's height and its scale. The flat pack is drawn on exactly that place. It
 * stands high enough to leave the polished floor under it for its reflection and the progress line (round 31, S1).
 */
export const PACK_REST = { y: -0.05, scale: 1.15 } as const;

/**
 * What the rip overlay shows around its 3D scene. The flat pack stands where the 3D pack will be until the scene is up and the
 * pack has arrived from the carousel (and throughout the plain cross-fade). The tear prompt waits for the 3D pack it talks
 * about, and for the payment: a pack still being paid for cannot be torn.
 */
export function ripStage(s: {
  mode: "3d" | "fade";
  sceneReady: boolean;
  /** The move from the carousel has ended (default: there was none). */
  arrived?: boolean;
  /** No tear has started yet. */
  hinting: boolean;
  /** The purchase is still being paid for. */
  paying?: boolean;
}): { flatPack: boolean; scene: boolean; hint: boolean; tearable: boolean } {
  if (s.mode === "fade") return { flatPack: true, scene: false, hint: false, tearable: false };
  const scene = s.sceneReady && s.arrived !== false;
  const tearable = scene && !s.paying;
  return { flatPack: !scene, scene, hint: tearable && s.hinting, tearable };
}

/** The 3D pack at rest, in pixels from the top left of the view: where the flat pack is drawn so the swap is not a jump. */
export function packPlace(view: Viewport): Rect {
  const halfW = (POUCH.width / 2) * PACK_REST.scale;
  const halfH = (POUCH.height / 2) * PACK_REST.scale;
  const a = project({ x: -halfW, y: PACK_REST.y + halfH, z: 0 }, view);
  const b = project({ x: halfW, y: PACK_REST.y - halfH, z: 0 }, view);
  return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
}

/** The still pack (reduced motion): no 3D pack to match, so it stands higher and smaller, with room under it for Open. */
export function stillPlace(view: Viewport): Rect {
  const width = Math.min(view.width - 64, 300, ((view.height - 260) * 600) / 1000);
  const height = (width * 1000) / 600;
  const top = Math.max(view.height * 0.2, (view.height - 120 - height) / 2 + 40);
  return { left: (view.width - width) / 2, top, width, height };
}

/**
 * The pack's reflection on the floor for the pack's pose (how far it has floated up from rest, scene units, and how far it has
 * turned): it moves down as the pack floats up and narrows as the pack turns. `dy` in pixels.
 */
export function reflectionOf(
  pose: { y: number; rotY: number },
  view: Viewport,
): { dy: number; scaleX: number } {
  const perUnit = view.height / visibleHeight();
  return { dy: pose.y * perUnit, scaleX: Math.cos(pose.rotY) };
}

/**
 * The vault door art behind the pack, Astra-made from the picked mockups: the portrait door of round 31 (S1) for a phone, and
 * the wide stage of ticket 64 (W2, the dark room) for a window the portrait door cannot cover without being blown up. Each has its glow (the
 * door's inside, tinted in the pack's colour by code) and its ring: the centre as fractions of the art's width and height,
 * and the ring's outer diameter as a fraction of its height.
 */
export const STAGE_ARTS = {
  portrait: {
    door: "/rip/stage-door.webp",
    glow: "/rip/stage-glow.webp",
    width: 860,
    height: 1535,
    ringX: 0.5,
    ringY: 0.43,
    ringD: 0.67,
    doorBlur: "/rip/stage-door-blur.webp",
    glowBlur: "/rip/stage-glow-blur.webp",
  },
  wide: {
    door: "/rip/stage-door-wide.webp",
    glow: "/rip/stage-glow-wide.webp",
    width: 1536,
    height: 1024,
    ringX: 0.5,
    ringY: 0.42,
    ringD: 0.7,
    doorBlur: "/rip/stage-door-wide-blur.webp",
    glowBlur: "/rip/stage-glow-wide-blur.webp",
  },
} as const;
export type StageArtKey = keyof typeof STAGE_ARTS;

/**
 * The stage once the pack has burst (ticket 64): blurred and dimmed so the Card, its words and the buttons are the focus. The
 * blurred art is baked (`scripts/bake-stage-blur.ts` writes each art's `doorBlur` and `glowBlur`), so the reveal is an
 * opacity fade, never a blur filter running during the burst. `blur` is the blur's sigma as a fraction of the art's height,
 * `dim` the brightness left on the door and its glow, `glowDim` on the 3D scene's own glow, `fadeMs` the fade's length.
 */
export const STAGE_REVEAL = { blur: 0.012, dim: 0.5, glowDim: 0.4, fadeMs: 450 } as const;

/** How far above the pack's centre the ring's centre stands, as a fraction of the view's height (as in the mockup). */
const RING_ABOVE_PACK = 0.12;

/** The portrait door never stands taller than this many window heights: past that the wide art takes over. */
const MAX_DOOR_HEIGHTS = 1.25;

/**
 * Which art the stage draws and where: always covering the view, with the ring's centre on the view's centre line and a little
 * above the pack's, as far as covering allows. A phone gets the portrait door. A window the portrait door would cover only by
 * standing taller than `MAX_DOOR_HEIGHTS` gets the wide art, drawn with its ring as big as the portrait door's is at that
 * height, so resizing across the switch leaves the ring where it was.
 */
export function stageArt(view: Viewport): Rect & { art: StageArtKey } {
  const portrait = STAGE_ARTS.portrait;
  const cap = (MAX_DOOR_HEIGHTS * view.height) / portrait.height;
  const coverOf = (a: { width: number; height: number }) =>
    Math.max(view.width / a.width, view.height / a.height);
  const key: StageArtKey = coverOf(portrait) <= cap ? "portrait" : "wide";
  const a = STAGE_ARTS[key];
  const ringPx = portrait.ringD * MAX_DOOR_HEIGHTS * view.height;
  const scale = key === "portrait" ? coverOf(a) : Math.max(coverOf(a), ringPx / (a.ringD * a.height));
  const width = a.width * scale;
  const height = a.height * scale;
  const place = packPlace(view);
  const wantTop = place.top + place.height / 2 - RING_ABOVE_PACK * view.height - a.ringY * height;
  const clamp = (v: number, lo: number) => Math.min(0, Math.max(lo, v));
  return {
    art: key,
    left: clamp(view.width / 2 - a.ringX * width, view.width - width),
    top: clamp(wantTop, view.height - height),
    width,
    height,
  };
}

/** The transform (origin at the top left) that puts the rip's pack `to` over the pressed pack `from`: the move starts there. */
export const arrivalFrom = (from: Rect, to: Rect): { dx: number; dy: number; scale: number } => ({
  dx: from.left - to.left,
  dy: from.top - to.top,
  scale: from.width / to.width,
});

/** One pack face (art, price, name) drawn as a texture, so a warm-up and the rip share the drawing. */
export const faceKey = (src: string, price: number, category?: string) => `${src}|${price}|${category ?? ""}`;
