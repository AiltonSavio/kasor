import { ICON_IDS } from "./categoryIcon";
import { SCENE_CATEGORIES } from "./packArt";
import { PACK_W, type PackLine } from "./packBox";
import { CATEGORIES, formatPrice, MIXED } from "./packs";
import { pouchPriceFor } from "./pouches";

/**
 * A token Pack's face: the token's name small at the top, its logo in the Pouch's disc, the Pack type on a plate
 * and the price under it. The Pouch's drawing says the Pack type and its colour says the price. The page's SVG and
 * the opening scene's canvas both draw from here.
 */

/** The disc every token Pouch is drawn with, in the Pack's 600 x 1000 box. */
export const TOKEN_DISC = { cx: PACK_W / 2, cy: 497, r: 131 } as const;

/** The rim drawn over the logo's cut edge. */
export const TOKEN_RIM = { colour: "rgb(255 255 255 / 0.9)", width: 5 } as const;

const typeOf = (category?: string) =>
  [...CATEGORIES, MIXED].find((c) => c.label === category || c.id === category) ?? MIXED;

export function tokenPackArt(price: number, category?: string): string {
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
  return { text, y: NAME.y, size, font: "sans", weight: 600, tracking: size * NAME.tracking, opacity: 0.94 };
}

export type TokenPlate = {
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

function plateOf(category: string | undefined, ink: string): TokenPlate {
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

export type TokenFace = {
  art: string;
  ink: string;
  shadow: string;
  name?: PackLine;
  plate: TokenPlate;
  price: PackLine;
};

export function tokenFace(pack: { price: number; category?: string; name?: string }): TokenFace {
  const { ink, shadow, deep } = INKS[pouchPriceFor(pack.price)] as (typeof INKS)[number];
  return {
    art: tokenPackArt(pack.price, pack.category),
    ink,
    shadow,
    name: nameLine(pack.name),
    plate: plateOf(pack.category, deep),
    price: {
      text: `${formatPrice(pack.price)} PACK`,
      y: PRICE.y,
      size: PRICE.size,
      font: "sans",
      weight: 700,
      tracking: PRICE.size * PRICE.tracking,
      opacity: 1,
    },
  };
}
