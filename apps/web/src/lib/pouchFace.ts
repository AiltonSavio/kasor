import { PRODUCT_NAME } from "./brand";
import { ICON_IDS } from "./categoryIcon";
import { CATEGORIES, formatPrice, MIXED } from "./packs";
import { pouchPriceFor } from "./pouches";
import { SEAL_COLOURS, SEAL_EDGE, SEAL_K, SEAL_VIEW } from "./seal";

/** The box every Pack face is drawn in, and one line of its lettering. */
export const PACK_W = 600;
export const PACK_H = 1000;

export type PackLine = {
  text: string;
  y: number;
  size: number;
  weight: number;
  tracking: number;
  opacity: number;
};

export const SCENE_CATEGORIES: readonly string[] = [
  "pokemon",
  "onepiece",
  "baseball",
  "football",
  "basketball",
  "riftbound",
  "mixed",
  "soccer",
  "sports",
  "lorcana",
  "dragonball",
  "anime",
];

export const TOKEN_DISC = { cx: PACK_W / 2, cy: 497, r: 131 } as const;

/** The rim drawn over the logo's cut edge. */
export const TOKEN_RIM = { colour: "rgb(255 255 255 / 0.9)", width: 5 } as const;

const typeOf = (category?: string) =>
  [...CATEGORIES, MIXED].find((c) => c.label === category || c.id === category) ?? MIXED;

export function pouchArtUrl(price: number, category?: string): string {
  const { id } = typeOf(category);
  return `/packs/token/${SCENE_CATEGORIES.includes(id) ? id : MIXED.id}-${pouchPriceFor(price)}.webp`;
}

const LIGHT = { ink: "#FFFFFF", shadow: "rgb(0 0 0 / 0.55)" };
const INKS: Record<number, { ink: string; shadow: string; deep: string }> = {
  25: { ...LIGHT, deep: "#0B4A2A" },
  50: { ...LIGHT, deep: "#5A3A06" },
  75: { ...LIGHT, deep: "#6A2410" },
  100: { ...LIGHT, deep: "#12266A" },
  250: { ...LIGHT, deep: "#3A1670" },
  500: { ...LIGHT, deep: "#6E0F1C" },
  1000: { ...LIGHT, deep: "#06454D" },
  2500: { ...LIGHT, deep: "#14120C" },
  5000: { ink: "#4A3A16", shadow: "rgb(255 255 255 / 0.5)", deep: "#4A3A16" },
};

const GLYPH_W = 0.62;
// Capitals spaced this wide run broader than the plate's: room for a name of W's.
const NAME_GLYPH_W = 0.7;
const NAME = { y: 128, size: 30, least: 20, tracking: 0.34, maxW: 0.76 * PACK_W };
const PLATE = { cy: 728, h: 72, size: 50, pad: 24, icon: 46, gap: 12, maxW: 0.87 * PACK_W, fill: "#FBF6E6" };
const PRICE = { y: 846, size: 44, tracking: 0.14 };

function nameLine(name?: string): PackLine | undefined {
  const full = name?.trim().toUpperCase();
  if (!full) return undefined;
  const widthAt = (chars: number, size: number) => chars * size * (NAME_GLYPH_W + NAME.tracking);
  const size = Math.max(NAME.least, Math.min(NAME.size, Math.floor(NAME.maxW / widthAt(full.length, 1))));
  const fits = Math.floor(NAME.maxW / widthAt(1, size));
  const text = full.length > fits ? `${full.slice(0, fits - 1).trimEnd()}…` : full;
  return { text, y: NAME.y, size, weight: 600, tracking: size * NAME.tracking, opacity: 0.94 };
}

export type PackPlate = {
  text: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  pad: number;
  skew: number;
  radius: number;
  weight: number;
  fill: string;
  ink: string;
  size: number;
  textX: number;
  textW: number;
  icon: { id: string; x: number; y: number; size: number };
};

function plateOf(category: string | undefined, ink: string): PackPlate {
  const type = typeOf(category);
  const text = (type === MIXED && category && category !== MIXED.label ? category : type.label).toUpperCase();
  const fixed = 2 * PLATE.pad + PLATE.icon + PLATE.gap;
  const size = Math.min(PLATE.size, Math.floor((PLATE.maxW - fixed) / (text.length * GLYPH_W)));
  const textW = text.length * size * GLYPH_W;
  const w = fixed + textW;
  const left = PACK_W / 2 - w / 2;
  return {
    text,
    cx: PACK_W / 2,
    cy: PLATE.cy,
    w,
    h: PLATE.h,
    pad: PLATE.pad,
    skew: -8,
    radius: 9,
    weight: 700,
    fill: PLATE.fill,
    ink,
    size,
    textX: left + PLATE.pad + PLATE.icon + PLATE.gap,
    textW,
    icon: {
      id: ICON_IDS.includes(type.id) ? type.id : MIXED.id,
      x: left + PLATE.pad,
      y: PLATE.cy - PLATE.icon / 2,
      size: PLATE.icon,
    },
  };
}

export type PackMark = { sealImage?: string; sealName?: string; sealPath?: string };
export type FaceOptions = PackMark & { price: number; category?: string };
export type LogoState = "ready" | "failed" | "unreadable";
type Mark =
  | { kind: "logo"; src: string }
  | { kind: "empty" }
  | { kind: "seal"; path: string }
  | { kind: "kasor" };

export const DISC_SEAL = {
  x: TOKEN_DISC.cx - TOKEN_DISC.r,
  y: TOKEN_DISC.cy - TOKEN_DISC.r,
  scale: (2 * TOKEN_DISC.r) / SEAL_VIEW,
  ink: SEAL_COLOURS.ink,
  brass: SEAL_COLOURS.paleBrass,
};

const KASOR_SIZE = 285;

/** Kasor's own seal: its scalloped edge stands in the disc's place, reaching a little past it, with the rim on the edge. */
export const KASOR_SEAL = {
  x: TOKEN_DISC.cx - KASOR_SIZE / 2,
  y: TOKEN_DISC.cy - KASOR_SIZE / 2,
  scale: KASOR_SIZE / SEAL_VIEW,
  edge: SEAL_EDGE,
  k: SEAL_K,
  brass: SEAL_COLOURS.brass,
  ink: SEAL_COLOURS.ink,
  rim: (TOKEN_RIM.width * SEAL_VIEW) / KASOR_SIZE,
};

function markFor({ sealImage, sealPath }: PackMark, state: LogoState): Mark {
  if (sealImage && state === "ready") return { kind: "logo", src: sealImage };
  if (sealImage && state === "unreadable") return { kind: "empty" };
  return sealPath ? { kind: "seal", path: sealPath } : { kind: "kasor" };
}

export type PouchFace = {
  mark: Mark;
  art: string;
  ink: string;
  shadow: string;
  name?: PackLine;
  plate: PackPlate;
  price: PackLine;
};

export function pouchFace(pack: FaceOptions, state: LogoState = "ready"): PouchFace {
  const { ink, shadow, deep } = INKS[pouchPriceFor(pack.price)] as (typeof INKS)[number];
  return {
    art: pouchArtUrl(pack.price, pack.category),
    ink,
    shadow,
    mark: markFor(pack, state),
    name: nameLine(
      pack.sealImage || pack.sealPath || pack.sealName !== undefined ? pack.sealName : PRODUCT_NAME,
    ),
    plate: plateOf(pack.category, deep),
    price: {
      text: `${formatPrice(pack.price)} PACK`,
      y: PRICE.y,
      size: PRICE.size,
      weight: 700,
      tracking: PRICE.size * PRICE.tracking,
      opacity: 1,
    },
  };
}
