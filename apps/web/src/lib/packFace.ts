import { packInkFor } from "./packArt";
import { formatPrice } from "./packs";
import { SEAL_KNOCKOUT, SEAL_VIEW } from "./seal";
/** The cache key of a drawn pack face: the same art, price and category draw the same face. */
export const faceKey = (src: string, price: number, category?: string) => `${src}|${price}|${category ?? ""}`;

export const PACK_W = 600;
export const PACK_H = 1000;

export type PackLine = {
  text: string;
  y: number;
  size: number;
  font: "serif" | "sans";
  weight: number;
  tracking: number;
  opacity: number;
};

const PRICE_MAX_W = 330;
const PRICE_SIZE = 124;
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

export const PACK_SEAL = { cx: PACK_W / 2, cy: 150, size: 76 } as const;

export const packSealTransform = () => {
  const s = PACK_SEAL.size / SEAL_VIEW;
  return { x: PACK_SEAL.cx - PACK_SEAL.size / 2, y: PACK_SEAL.cy - PACK_SEAL.size / 2, scale: s };
};

const faces = new Map<string, Promise<string>>();

export function packFaceUrl(
  src: string,
  price: number,
  category?: string,
  sealPath?: string,
): Promise<string> {
  // Edited wrappers belong to one preview. Never retain their data URLs in the shared face cache.
  if (sealPath || src.startsWith("data:")) return drawFace(src, price, category, sealPath);
  const key = faceKey(src, price, category);
  let face = faces.get(key);
  if (!face) {
    face = drawFace(src, price, category);
    faces.set(key, face);
    face.catch(() => faces.delete(key));
  }
  return face;
}

async function drawFace(src: string, price: number, category?: string, sealPath?: string): Promise<string> {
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
  ctx.fill(new Path2D(sealPath ?? SEAL_KNOCKOUT), "evenodd");
  ctx.restore();
  for (const line of packLettering(price, category)) {
    ctx.font = `${line.weight} ${line.size * scale}px ${family[line.font]}`;
    ctx.letterSpacing = `${line.tracking * scale}px`;
    ctx.globalAlpha = line.opacity;
    ctx.fillText(line.text, canvas.width / 2, line.y * scale);
  }
  return canvas.toDataURL("image/webp", 0.92);
}
