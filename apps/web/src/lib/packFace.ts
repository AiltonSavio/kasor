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

const decodedImage = async (src: string) => {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  return image;
};

/** A token image the page already showed may sit in the cache without permission to read its pixels: ask afresh. */
export function readableLogo(image: string) {
  if (!image.startsWith("https://")) return image;
  const url = new URL(image);
  url.search += `${url.search ? "&" : "?"}kasor-seal=1`;
  return url.href;
}

/** A token's logo ready to draw on a canvas, or undefined if it cannot load or be read. */
export async function tokenLogoImage(logo: string): Promise<HTMLImageElement | undefined> {
  try {
    return await decodedImage(readableLogo(logo));
  } catch {
    return undefined;
  }
}

/** The images of a token's medallion, or undefined if either cannot load: the Pack then prints the plain seal. */
async function medallionImages(logo: string) {
  const [cut, ring] = await Promise.all([
    tokenLogoImage(logo),
    decodedImage(MEDALLION.ringArt).catch(() => undefined),
  ]);
  return cut && ring ? { logo: cut, ring } : undefined;
}

/**
 * A logo cut round at radius `r` round (`cx`, `cy`), its middle square filling the disc, on the medallion's pale foil
 * well, which shows through a transparent logo.
 */
export function drawLogoDisc(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement,
  { cx, cy, r }: { cx: number; cy: number; r: number },
) {
  const { well } = MEDALLION;
  ctx.save();
  ctx.shadowColor = "transparent";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  const [x, y] = [cx - r + 2 * r * well.x, cy - r + 2 * r * well.y];
  const light = ctx.createRadialGradient(x, y, 0, x, y, 2 * r * well.reach);
  light.addColorStop(0, well.light);
  light.addColorStop(1, well.shade);
  ctx.fillStyle = light;
  ctx.fill();
  ctx.clip();
  const side = Math.min(logo.naturalWidth, logo.naturalHeight);
  const [left, top] = [(logo.naturalWidth - side) / 2, (logo.naturalHeight - side) / 2];
  ctx.drawImage(logo, left, top, side, side, cx - r, cy - r, 2 * r, 2 * r);
  ctx.restore();
}

/** The medallion in the seal's 64-unit box: the logo cut round on its foil well, without shadow, then the ring. */
function drawMedallion(
  ctx: CanvasRenderingContext2D,
  { logo, ring }: { logo: HTMLImageElement; ring: HTMLImageElement },
) {
  const { outerRadius: c, logoRadius: r } = MEDALLION;
  drawLogoDisc(ctx, logo, { cx: c, cy: c, r });
  ctx.drawImage(ring, 0, 0, 2 * c, 2 * c);
}

async function drawFace(
  src: string,
  price: number,
  category?: string,
  sealPath?: string,
  sealImage?: string,
): Promise<string> {
  const [image, medallion] = await Promise.all([
    decodedImage(src),
    sealImage ? medallionImages(sealImage) : undefined,
  ]);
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
  if (medallion) drawMedallion(ctx, medallion);
  else ctx.fill(new Path2D(sealPath ?? SEAL_KNOCKOUT), "evenodd");
  ctx.restore();
  for (const line of packLettering(price, category)) {
    ctx.font = `${line.weight} ${line.size * scale}px ${family[line.font]}`;
    ctx.letterSpacing = `${line.tracking * scale}px`;
    ctx.globalAlpha = line.opacity;
    ctx.fillText(line.text, canvas.width / 2, line.y * scale);
  }
  return canvas.toDataURL("image/webp", 0.92);
}
