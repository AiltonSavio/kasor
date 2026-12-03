import { project, type Rect, type Viewport, visibleHeight } from "./handover";
import { POUCH } from "./pouch";

export const PACK_REST = { y: -0.05, scale: 1.15 } as const;

export function ripStage(s: {
  mode: "3d" | "fade";
  sceneReady: boolean;
  arrived?: boolean;
  hinting: boolean;
  paying?: boolean;
}): { flatPack: boolean; scene: boolean; hint: boolean; tearable: boolean } {
  if (s.mode === "fade") return { flatPack: true, scene: false, hint: false, tearable: false };
  const scene = s.sceneReady && s.arrived !== false;
  const tearable = scene && !s.paying;
  return { flatPack: !scene, scene, hint: tearable && s.hinting, tearable };
}

export function packPlace(view: Viewport): Rect {
  const halfW = (POUCH.width / 2) * PACK_REST.scale;
  const halfH = (POUCH.height / 2) * PACK_REST.scale;
  const a = project({ x: -halfW, y: PACK_REST.y + halfH, z: 0 }, view);
  const b = project({ x: halfW, y: PACK_REST.y - halfH, z: 0 }, view);
  return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
}

export function stillPlace(view: Viewport): Rect {
  const width = Math.min(view.width - 64, 300, ((view.height - 260) * 600) / 1000);
  const height = (width * 1000) / 600;
  const top = Math.max(view.height * 0.2, (view.height - 120 - height) / 2 + 40);
  return { left: (view.width - width) / 2, top, width, height };
}

export function reflectionOf(
  pose: { y: number; rotY: number },
  view: Viewport,
): { dy: number; scaleX: number } {
  const perUnit = view.height / visibleHeight();
  return { dy: pose.y * perUnit, scaleX: Math.cos(pose.rotY) };
}

export const STAGE_ARTS = {
  portrait: {
    width: 860,
    height: 1535,
    ringX: 0.5,
    ringY: 0.43,
    ringD: 0.67,
    sharp: { door: "/rip/stage-door.webp", glow: "/rip/stage-glow.webp" },
    blurred: { door: "/rip/stage-door-blur.webp", glow: "/rip/stage-glow-blur.webp" },
  },
  wide: {
    width: 2460,
    height: 1024,
    ringX: 0.5,
    ringY: 0.42,
    ringD: 0.7,
    sharp: { door: "/rip/stage-door-wide.webp", glow: "/rip/stage-glow-wide.webp" },
    blurred: { door: "/rip/stage-door-wide-blur.webp", glow: "/rip/stage-glow-wide-blur.webp" },
  },
} as const;
export type StageArtKey = keyof typeof STAGE_ARTS;

export const STAGE_BLUR = { blur: 0.012, brightness: 0.4, glowBrightness: 0.1, fadeMs: 450 } as const;

const RING_ABOVE_PACK = 0.12;

const MAX_DOOR_HEIGHTS = 1.25;

export function stageArt(view: Viewport): Rect & { art: StageArtKey } {
  const coverScale = (a: { width: number; height: number }) =>
    Math.max(view.width / a.width, view.height / a.height);
  const portrait = STAGE_ARTS.portrait;
  const fitsPortrait = coverScale(portrait) * portrait.height <= MAX_DOOR_HEIGHTS * view.height;
  const art: StageArtKey = fitsPortrait ? "portrait" : "wide";
  const { ringX, ringY } = STAGE_ARTS[art];
  const scale = coverScale(STAGE_ARTS[art]);
  const width = STAGE_ARTS[art].width * scale;
  const height = STAGE_ARTS[art].height * scale;
  const place = packPlace(view);
  const ringTop = place.top + place.height / 2 - RING_ABOVE_PACK * view.height - ringY * height;
  const within = (v: number, lowest: number) => Math.min(0, Math.max(lowest, v));
  return {
    art,
    left: within(view.width / 2 - ringX * width, view.width - width),
    top: within(ringTop, view.height - height),
    width,
    height,
  };
}

export const arrivalFrom = (from: Rect, to: Rect): { dx: number; dy: number; scale: number } => ({
  dx: from.left - to.left,
  dy: from.top - to.top,
  scale: from.width / to.width,
});

export const faceKey = (src: string, price: number, category?: string) => `${src}|${price}|${category ?? ""}`;
