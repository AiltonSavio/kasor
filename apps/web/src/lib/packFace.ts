/**
 * The lettering set over a pack's art. The art carries no words, numbers or logo: it leaves a calm top area for the
 * Kasor mark and the franchise name, and a calm lower band for the price. One spec, in the art's own 600 x 1000 units,
 * draws the same lettering in the page (an SVG over the image) and on the 3D pack's texture (a canvas).
 */

import { packInkFor } from "./packArt";
import { formatPrice } from "./packs";
import { faceKey } from "./rip3d/stage";
import { SEAL_KNOCKOUT, SEAL_VIEW } from "./seal";

export const PACK_W = 600;
export const PACK_H = 1000;

export type PackLine = {
  text: string;
  /** Baseline, in art units from the top. */
  y: number;
  size: number;
  font: "serif" | "sans";
  weight: number;
  /** Letter spacing in art units. */
  tracking: number;
  opacity: number;
};

/** The widest a price may be set before it is made smaller, in art units (the pouch is about 470 wide). */
const PRICE_MAX_W = 330;
const PRICE_SIZE = 124;
/** Inter Tight bold numerals and "$" are about 0.6 of their size wide. */
const PRICE_GLYPH_W = 0.6;

export function packLettering(price: number, category?: string): PackLine[] {
  const priceText = formatPrice(price);
  const priceSize = Math.min(PRICE_SIZE, Math.floor(PRICE_MAX_W / (priceText.length * PRICE_GLYPH_W)));
  const lines: PackLine[] = [];
  if (category) {
    lines.push({
      text: category.toUpperCase(),
      y: 232,
      size: 34,
      font: "sans",
      weight: 600,
      tracking: 5,
      opacity: 1,
    });
  }
  lines.push({
    text: priceText,
    y: 868,
    size: priceSize,
    font: "sans",
    weight: 700,
    tracking: -2,
    opacity: 1,
  });
  return lines;
}

/** The Kasor seal at the top of the pack, in the pack's ink with its K knocked out so the foil shows through. */
export const PACK_SEAL = { cx: PACK_W / 2, cy: 150, size: 76 } as const;

/** The transform that places the seal's 64-unit view at `PACK_SEAL`, in art units. */
export const packSealTransform = () => {
  const s = PACK_SEAL.size / SEAL_VIEW;
  return { x: PACK_SEAL.cx - PACK_SEAL.size / 2, y: PACK_SEAL.cy - PACK_SEAL.size / 2, scale: s };
};

const faces = new Map<string, Promise<string>>();

/**
 * The pack art with its lettering set on it, as a data URL, for the 3D pack's texture. Waits for the page's fonts so the
 * lettering uses the same faces as the page. Drawn once per face: the main page warms it for the chosen pack before the tap.
 */
export function packFaceUrl(src: string, price: number, category?: string): Promise<string> {
  const key = faceKey(src, price, category);
  let face = faces.get(key);
  if (!face) {
    face = drawFace(src, price, category);
    faces.set(key, face);
    face.catch(() => faces.delete(key));
  }
  return face;
}

async function drawFace(src: string, price: number, category?: string): Promise<string> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return src;
  ctx.drawImage(image, 0, 0);
  const scale = canvas.width / PACK_W;
  const css = getComputedStyle(document.documentElement);
  const family = {
    serif: `${css.getPropertyValue("--font-serif").trim() || "serif"}`,
    sans: `${css.getPropertyValue("--font-sans").trim() || "sans-serif"}`,
  };
  const { ink, shadow } = packInkFor(price);
  ctx.textAlign = "center";
  ctx.fillStyle = ink;
  ctx.shadowColor = shadow;
  ctx.shadowBlur = 3 * scale;
  ctx.shadowOffsetY = 1.5 * scale;
  const seal = packSealTransform();
  ctx.save();
  ctx.translate(seal.x * scale, seal.y * scale);
  ctx.scale(seal.scale * scale, seal.scale * scale);
  ctx.fill(new Path2D(SEAL_KNOCKOUT), "evenodd");
  ctx.restore();
  for (const line of packLettering(price, category)) {
    ctx.font = `${line.weight} ${line.size * scale}px ${family[line.font]}`;
    ctx.letterSpacing = `${line.tracking * scale}px`;
    ctx.globalAlpha = line.opacity;
    ctx.fillText(line.text, canvas.width / 2, line.y * scale);
  }
  return canvas.toDataURL("image/webp", 0.92);
}
