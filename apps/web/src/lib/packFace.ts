import { packInkFor } from "./packArt";
import { formatPrice } from "./packs";
import { SEAL_KNOCKOUT, SEAL_VIEW } from "./seal";
import { MEDALLION } from "./tokenMedallion";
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
  sealImage?: string,
): Promise<string> {
  // Edited wrappers belong to one preview. Never retain their data URLs in the shared face cache.
  if (sealPath || sealImage || src.startsWith("data:"))
    return drawFace(src, price, category, sealPath, sealImage);
  const key = faceKey(src, price, category);
  let face = faces.get(key);
  if (!face) {
    face = drawFace(src, price, category);
    faces.set(key, face);
    face.catch(() => faces.delete(key));
  }
  return face;
}

const loaded = async (src: string) => {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  return image;
};

// A token image the page already showed may sit in the cache without permission to read its pixels: ask afresh.
function readableLogo(image: string) {
  if (!image.startsWith("https://")) return image;
  const url = new URL(image);
  url.search += `${url.search ? "&" : "?"}kasor-seal=1`;
  return url.href;
}

/** The token's medallion (the logo cut round on its foil well, under the ring), or undefined if a part cannot load. */
async function medallion(logo: string) {
  try {
    return await Promise.all([loaded(readableLogo(logo)), loaded(MEDALLION.ring)]);
  } catch {
    return undefined;
  }
}

async function drawFace(
  src: string,
  price: number,
  category?: string,
  sealPath?: string,
  sealImage?: string,
): Promise<string> {
  const [image, medal] = await Promise.all([loaded(src), sealImage ? medallion(sealImage) : undefined]);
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
  if (medal) {
    const [logo, ring] = medal;
    const { outer, logo: r, well } = MEDALLION;
    ctx.shadowColor = "transparent";
    ctx.beginPath();
    ctx.arc(outer, outer, r, 0, 2 * Math.PI);
    // The page's SVG well: a radial gradient centred at 38% x 32% of the well's box, reaching 75% of its side.
    const [fx, fy] = [outer - 0.24 * r, outer - 0.36 * r];
    const fill = ctx.createRadialGradient(fx, fy, 0, fx, fy, 1.5 * r);
    fill.addColorStop(0, well[0]);
    fill.addColorStop(1, well[1]);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.clip();
    const side = Math.min(logo.naturalWidth, logo.naturalHeight);
    ctx.drawImage(
      logo,
      (logo.naturalWidth - side) / 2,
      (logo.naturalHeight - side) / 2,
      side,
      side,
      outer - r,
      outer - r,
      2 * r,
      2 * r,
    );
    ctx.restore();
    ctx.save();
    ctx.translate(seal.x * scale, seal.y * scale);
    ctx.scale(seal.scale * scale, seal.scale * scale);
    ctx.drawImage(ring, 0, 0, 2 * outer, 2 * outer);
  } else ctx.fill(new Path2D(sealPath ?? SEAL_KNOCKOUT), "evenodd");
  ctx.restore();
  for (const line of packLettering(price, category)) {
    ctx.font = `${line.weight} ${line.size * scale}px ${family[line.font]}`;
    ctx.letterSpacing = `${line.tracking * scale}px`;
    ctx.globalAlpha = line.opacity;
    ctx.fillText(line.text, canvas.width / 2, line.y * scale);
  }
  return canvas.toDataURL("image/webp", 0.92);
}
