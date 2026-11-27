/**
 * The lettering set over a pack's art. The art carries no words, numbers or logo: it leaves a calm top area for the
 * Kasor mark and the franchise name, and a calm lower band for the price. One spec, in the art's own 600 x 1000 units,
 * draws the same lettering in the page (an SVG over the image) and on the 3D pack's texture (a canvas).
 */

import { packInkFor } from "./packArt";
import { engraveLayers, engraveStyle, engraveTransform, hasEngraving, type Layer, OVAL } from "./packEngrave";
import { centreShapes, centreStyle, hasCentre, OBJECT_VIEW, PACK_CENTRE, type Shape } from "./packObject";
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
  const priceText = `$${price}`;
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

/** The transform that places the centre object's view at `PACK_CENTRE`, in art units. */
export const packCentreTransform = () => {
  const s = PACK_CENTRE.size / OBJECT_VIEW;
  return { x: PACK_CENTRE.cx - PACK_CENTRE.size / 2, y: PACK_CENTRE.cy - PACK_CENTRE.size / 2, scale: s };
};

/** Draws shapes on a canvas exactly as the page's SVG draws them (round joins and caps, even-odd where asked). */
export function drawShapes(ctx: CanvasRenderingContext2D, shapes: Shape[]) {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const s of shapes) {
    const path = new Path2D(s.d);
    ctx.globalAlpha = s.opacity ?? 1;
    if (s.fill) {
      ctx.fillStyle = s.fill;
      ctx.fill(path, s.evenodd ? "evenodd" : "nonzero");
    }
    if (s.stroke) {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.width ?? 1;
      ctx.stroke(path);
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * Draws an engraving's layers on the art's canvas exactly as the page's SVG does: each layer on its own sheet, clipped to its
 * region with the later regions cut out, then laid down inside the oval.
 */
export function drawEngraving(ctx: CanvasRenderingContext2D, scale: number, layers: Layer[]) {
  const t = engraveTransform();
  const sheet = document.createElement("canvas");
  sheet.width = ctx.canvas.width;
  sheet.height = ctx.canvas.height;
  const s = sheet.getContext("2d");
  if (!s) return;
  for (const layer of layers) {
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalCompositeOperation = "source-over";
    s.clearRect(0, 0, sheet.width, sheet.height);
    s.setTransform(scale * t.scale, 0, 0, scale * t.scale, scale * t.x, scale * t.y);
    s.save();
    if (layer.clip) s.clip(new Path2D(layer.clip));
    drawShapes(s, layer.shapes);
    s.restore();
    if (layer.knock.length > 0) {
      s.globalCompositeOperation = "destination-out";
      for (const d of layer.knock) s.fill(new Path2D(d));
    }
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(OVAL.cx * scale, OVAL.cy * scale, OVAL.rx * scale, OVAL.ry * scale, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(sheet, 0, 0);
    ctx.restore();
  }
}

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
  const engrave = engraveStyle();
  if (engrave && hasEngraving(category, price)) {
    drawEngraving(ctx, scale, engraveLayers(category, price, engrave, ink));
  }
  const centre = centreStyle();
  if (centre && hasCentre(category, price)) {
    const t = packCentreTransform();
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(t.x, t.y);
    ctx.scale(t.scale, t.scale);
    drawShapes(ctx, centreShapes(category, price, centre, ink));
    ctx.restore();
  }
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
