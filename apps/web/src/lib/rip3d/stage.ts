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
 * The vault door art behind the pack (round 31, S1: `public/rip/stage-door.webp` and its glow, Astra-made from the picked
 * mockup): its size, and where its ring's centre is, as a fraction of its height.
 */
export const STAGE_ART = { width: 860, height: 1535, ringY: 0.43 } as const;
/** How far above the pack's centre the ring's centre stands, as a fraction of the view's height (as in the mockup). */
const RING_ABOVE_PACK = 0.12;

/** The door never stands taller than this many window heights: on a wide desktop window it is framed, not blown up. */
const MAX_DOOR_HEIGHTS = 1.25;

/**
 * Where the door art is drawn: it covers a phone's view, with its ring's centre a little above the pack's, as far as covering
 * allows. On a wide window it stops growing at `MAX_DOOR_HEIGHTS` and is `framed`: centred, with its sides faded into the ground.
 */
export function stageArt(view: Viewport): Rect & { framed: boolean } {
  const cover = Math.max(view.width / STAGE_ART.width, view.height / STAGE_ART.height);
  const scale = Math.min(cover, (MAX_DOOR_HEIGHTS * view.height) / STAGE_ART.height);
  const width = STAGE_ART.width * scale;
  const height = STAGE_ART.height * scale;
  const place = packPlace(view);
  const want = place.top + place.height / 2 - RING_ABOVE_PACK * view.height - STAGE_ART.ringY * height;
  const top = Math.min(0, Math.max(view.height - height, want));
  return { left: (view.width - width) / 2, top, width, height, framed: scale < cover };
}

/** The transform (origin at the top left) that puts the rip's pack `to` over the pressed pack `from`: the move starts there. */
export const arrivalFrom = (from: Rect, to: Rect): { dx: number; dy: number; scale: number } => ({
  dx: from.left - to.left,
  dy: from.top - to.top,
  scale: from.width / to.width,
});

/** One pack face (art, price, name) drawn as a texture, so a warm-up and the rip share the drawing. */
export const faceKey = (src: string, price: number, category?: string) => `${src}|${price}|${category ?? ""}`;
