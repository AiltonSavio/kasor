import { categoryIcon, ICON_STROKE, ICON_VIEW } from "./categoryIcon";
import { packInkFor } from "./packArt";
import { PACK_W, type PackLine } from "./packBox";
import { formatPrice } from "./packs";
import { SEAL_KNOCKOUT, SEAL_VIEW } from "./seal";
import { TOKEN_DISC, TOKEN_RIM, type TokenFace, tokenFace } from "./tokenFace";
import { MEDALLION } from "./tokenMedallion";

export { PACK_H, PACK_W, type PackLine } from "./packBox";

/** The cache key of a drawn pack face: the same art, price and category draw the same face. */
export const faceKey = (src: string, price: number, category?: string) => `${src}|${price}|${category ?? ""}`;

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
  sealName?: string,
): Promise<string> {
  // Edited Pouches belong to one preview. Never retain their data URLs in the shared face cache.
  if (sealPath || sealImage || src.startsWith("data:"))
    return drawFace(src, price, category, sealPath, sealImage, sealName);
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

/** Whether an image loads at all, readable by a canvas or not. */
const loads = (src: string) =>
  new Promise<boolean>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    image.src = src;
  });

/**
 * A token's logo and its Pack's Pouch. Undefined if the Pouch or the logo cannot load: the plain Pack is drawn then,
 * as the page draws it. A logo the page shows but whose host lets no canvas read it leaves `logo` out: the Pouch is
 * drawn with its disc empty, so the Pack keeps its look when the opening scene takes over from the page.
 */
async function tokenImages(logo: string, face: TokenFace) {
  const [cut, art] = await Promise.all([tokenLogoImage(logo), decodedImage(face.art).catch(() => undefined)]);
  if (!art) return undefined;
  if (cut) return { logo: cut, art };
  return (await loads(logo)) ? { art } : undefined;
}

/**
 * A logo cut round at radius `r` round (`cx`, `cy`), its middle square filling the disc. With `well` it sits on the
 * pale foil well, which shows through a transparent logo; without, what is drawn under it shows through.
 */
export function drawLogoDisc(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement,
  { cx, cy, r, well = true }: { cx: number; cy: number; r: number; well?: boolean },
) {
  ctx.save();
  ctx.shadowColor = "transparent";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  if (well) {
    const { x: wx, y: wy, reach, light: pale, shade } = MEDALLION.well;
    const [x, y] = [cx - r + 2 * r * wx, cy - r + 2 * r * wy];
    const light = ctx.createRadialGradient(x, y, 0, x, y, 2 * r * reach);
    light.addColorStop(0, pale);
    light.addColorStop(1, shade);
    ctx.fillStyle = light;
    ctx.fill();
  }
  ctx.clip();
  const side = Math.min(logo.naturalWidth, logo.naturalHeight);
  const [left, top] = [(logo.naturalWidth - side) / 2, (logo.naturalHeight - side) / 2];
  ctx.drawImage(logo, left, top, side, side, cx - r, cy - r, 2 * r, 2 * r);
  ctx.restore();
}

type Fonts = { serif: string; sans: string };

function drawLine(ctx: CanvasRenderingContext2D, line: PackLine, family: Fonts, scale: number) {
  ctx.font = `${line.weight} ${line.size * scale}px ${family[line.font]}`;
  ctx.letterSpacing = `${line.tracking * scale}px`;
  ctx.globalAlpha = line.opacity;
  ctx.fillText(line.text, (PACK_W / 2) * scale, line.y * scale);
  ctx.globalAlpha = 1;
}

/** The token's marks over its Pouch, in the Pack's 600-unit box: as `TokenMarks` draws them on the page. */
export function drawTokenMarks(
  ctx: CanvasRenderingContext2D,
  face: TokenFace,
  logo: HTMLImageElement | undefined,
  family: Fonts,
  scale: number,
) {
  const { plate } = face;
  ctx.save();
  ctx.scale(scale, scale);
  if (logo) {
    drawLogoDisc(ctx, logo, { ...TOKEN_DISC, well: false });
    ctx.beginPath();
    ctx.arc(TOKEN_DISC.cx, TOKEN_DISC.cy, TOKEN_DISC.r, 0, 2 * Math.PI);
    ctx.strokeStyle = TOKEN_RIM.colour;
    ctx.lineWidth = TOKEN_RIM.width;
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(plate.cx, plate.cy);
  ctx.transform(1, 0, Math.tan((plate.skew * Math.PI) / 180), 1, 0, 0);
  ctx.fillStyle = plate.fill;
  ctx.beginPath();
  ctx.roundRect(-plate.w / 2, -plate.h / 2, plate.w, plate.h, plate.radius);
  ctx.fill();
  ctx.restore();
  ctx.shadowColor = "transparent";
  ctx.save();
  ctx.translate(plate.icon.x, plate.icon.y);
  ctx.scale(plate.icon.size / ICON_VIEW, plate.icon.size / ICON_VIEW);
  ctx.lineWidth = ICON_STROKE;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const shape of categoryIcon(plate.icon.id)) {
    const colour = shape.kind === "accent" || shape.kind === "accent-line" ? shape.colour : plate.ink;
    ctx.fillStyle = colour;
    ctx.strokeStyle = colour;
    if (shape.kind === "line" || shape.kind === "accent-line") ctx.stroke(new Path2D(shape.d));
    else ctx.fill(new Path2D(shape.d));
  }
  ctx.restore();
  ctx.fillStyle = plate.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `${plate.weight} ${plate.size}px ${family.sans}`;
  ctx.letterSpacing = "0px";
  const spare = plate.textW - ctx.measureText(plate.text).width;
  ctx.letterSpacing = `${spare / Math.max(1, plate.text.length - 1)}px`;
  ctx.fillText(plate.text, plate.textX, plate.cy);
  ctx.restore();
}

async function drawFace(
  src: string,
  price: number,
  category?: string,
  sealPath?: string,
  sealImage?: string,
  sealName?: string,
): Promise<string> {
  const face = sealImage ? tokenFace({ price, category, name: sealName }) : undefined;
  const token = face && sealImage ? await tokenImages(sealImage, face) : undefined;
  const image = token?.art ?? (await decodedImage(src));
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
  const { ink, shadow } = face && token ? face : packInkFor(price);
  ctx.textAlign = "center";
  ctx.fillStyle = ink;
  ctx.shadowColor = shadow;
  ctx.shadowBlur = 3 * scale;
  ctx.shadowOffsetY = 1.5 * scale;
  if (face && token) {
    drawTokenMarks(ctx, face, token.logo, family, scale);
    for (const line of [face.name, face.price]) if (line) drawLine(ctx, line, family, scale);
    return canvas.toDataURL("image/webp", 0.92);
  }
  const seal = packSealTransform();
  ctx.save();
  ctx.translate(seal.x * scale, seal.y * scale);
  ctx.scale(seal.scale * scale, seal.scale * scale);
  ctx.fill(new Path2D(sealPath ?? SEAL_KNOCKOUT), "evenodd");
  ctx.restore();
  for (const line of packLettering(price, category)) drawLine(ctx, line, family, scale);
  return canvas.toDataURL("image/webp", 0.92);
}
