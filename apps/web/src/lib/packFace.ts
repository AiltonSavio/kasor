import { categoryIcon, ICON_STROKE, ICON_VIEW } from "./categoryIcon";
import {
  DISC_SEAL,
  type FaceOptions,
  KASOR_SEAL,
  PACK_W,
  type PackLine,
  type PouchFace,
  pouchFace,
  TOKEN_DISC,
  TOKEN_RIM,
} from "./pouchFace";
import { MEDALLION } from "./tokenMedallion";

export const faceKey = ({ price, category, sealImage, sealPath, sealName }: FaceOptions) =>
  JSON.stringify([price, category, sealImage, sealPath, sealName]);

// Token names and logo URLs can vary without limit. Retain only recent rip textures.
const faces = new Map<string, Promise<string>>();
const MAX_FACES = 16;

export function packFaceUrl(options: FaceOptions): Promise<string> {
  // A logo is asked for afresh each rip: one that failed to load once must not stay a seal in the cache.
  if (options.sealImage) return drawFace(options);
  const key = faceKey(options);
  const cached = faces.get(key);
  if (cached) return cached;
  const face = drawFace(options);
  if (faces.size >= MAX_FACES) {
    const oldest = faces.keys().next();
    if (!oldest.done) faces.delete(oldest.value);
  }
  faces.set(key, face);
  face.catch(() => {
    if (faces.get(key) === face) faces.delete(key);
  });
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

function drawLine(ctx: CanvasRenderingContext2D, line: PackLine, family: string, scale: number) {
  ctx.font = `${line.weight} ${line.size * scale}px ${family}`;
  ctx.letterSpacing = `${line.tracking * scale}px`;
  ctx.globalAlpha = line.opacity;
  ctx.fillText(line.text, (PACK_W / 2) * scale, line.y * scale);
  ctx.globalAlpha = 1;
}

/** The Pouch's marks in the Pack's 600-unit box. */
export function drawPackMarks(
  ctx: CanvasRenderingContext2D,
  face: PouchFace,
  logo: HTMLImageElement | undefined,
  family: string,
  scale: number,
) {
  const { plate } = face;
  ctx.save();
  ctx.scale(scale, scale);
  if (face.mark.kind === "logo" && logo) drawLogoDisc(ctx, logo, { ...TOKEN_DISC, well: false });
  if (face.mark.kind === "seal") {
    ctx.save();
    ctx.beginPath();
    ctx.arc(TOKEN_DISC.cx, TOKEN_DISC.cy, TOKEN_DISC.r, 0, 2 * Math.PI);
    ctx.fillStyle = DISC_SEAL.ink;
    ctx.fill();
    ctx.translate(DISC_SEAL.x, DISC_SEAL.y);
    ctx.scale(DISC_SEAL.scale, DISC_SEAL.scale);
    ctx.fillStyle = DISC_SEAL.brass;
    ctx.fill(new Path2D(face.mark.path), "evenodd");
    ctx.restore();
  }
  if (face.mark.kind === "kasor") {
    const edge = new Path2D(KASOR_SEAL.edge);
    ctx.save();
    ctx.translate(KASOR_SEAL.x, KASOR_SEAL.y);
    ctx.scale(KASOR_SEAL.scale, KASOR_SEAL.scale);
    ctx.fillStyle = KASOR_SEAL.brass;
    ctx.fill(edge);
    ctx.strokeStyle = TOKEN_RIM.colour;
    ctx.lineWidth = KASOR_SEAL.rim;
    ctx.lineJoin = "round";
    ctx.stroke(edge);
    ctx.fillStyle = KASOR_SEAL.ink;
    ctx.fill(new Path2D(KASOR_SEAL.k));
    ctx.restore();
  }
  if (face.mark.kind === "logo" || face.mark.kind === "seal") {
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
  ctx.font = `${plate.weight} ${plate.size}px ${family}`;
  ctx.letterSpacing = "0px";
  const spare = plate.textW - ctx.measureText(plate.text).width;
  ctx.letterSpacing = `${spare / Math.max(1, plate.text.length - 1)}px`;
  ctx.fillText(plate.text, plate.textX, plate.cy);
  ctx.restore();
}

async function drawFace(options: FaceOptions): Promise<string> {
  let face = pouchFace(options);
  const { mark } = face;
  const [image, logo] = await Promise.all([
    decodedImage(face.art),
    mark.kind === "logo" ? tokenLogoImage(mark.src) : undefined,
  ]);
  // A host may allow display but refuse canvas access to the pixels.
  if (mark.kind === "logo" && !logo)
    face = pouchFace(options, (await loads(mark.src)) ? "unreadable" : "failed");
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return face.art;
  ctx.drawImage(image, 0, 0);
  const scale = canvas.width / PACK_W;
  const css = getComputedStyle(document.documentElement);
  const family = css.getPropertyValue("--font-sans").trim() || "sans-serif";
  const { ink, shadow } = face;
  ctx.textAlign = "center";
  ctx.fillStyle = ink;
  ctx.shadowColor = shadow;
  ctx.shadowBlur = 3 * scale;
  ctx.shadowOffsetY = 1.5 * scale;
  drawPackMarks(ctx, face, logo, family, scale);
  for (const line of [face.name, face.price]) if (line) drawLine(ctx, line, family, scale);
  return canvas.toDataURL("image/webp", 0.92);
}
