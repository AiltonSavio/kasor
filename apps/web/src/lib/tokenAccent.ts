import type { CSSProperties } from "react";

/** WCAG relative luminance of a `#rrggbb` colour. */
export function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Black or white, whichever reads on `color`: at 0.179 both give 4.58:1, so the pick always clears 4.5:1. */
export function ink(color: string) {
  return luminance(color) > 0.179 ? "#000000" : "#ffffff";
}

export function imageAt(src: string) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  return image.decode().then(() => image);
}

/**
 * The image asked for afresh, past the browser's cache. CoinGecko allows reading a logo's pixels only in its answer to a
 * request that asks to, and says so in no `Vary`: a copy cached by a plain `<img>` is shown but refused to a canvas.
 */
async function freshImageAt(src: string) {
  const answer = await fetch(src, { cache: "reload", credentials: "omit" });
  if (!answer.ok) throw new Error(`The logo answered ${answer.status}`);
  const url = URL.createObjectURL(await answer.blob());
  try {
    return await imageAt(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Kasor's own accent: a token page keeps it when its logo gives no colour to use. */
export const KASOR_GOLD = "#e6c98a";

/**
 * `accent` fills (the main button, the active chip), `ink` is the text on it, `text` is the accent as words or lines
 * on the page's ground (links, Copy link), lightened until it reads 4.5:1 there.
 */
export type PageAccent = { accent: string; ink: string; text: string; fromLogo: boolean };

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** A colour chosen by hand (a creator's saved design) as a page accent, with the ink that reads on it. */
export const pageAccent = (color: string): PageAccent => ({
  accent: color,
  ink: ink(color),
  text: onGround(color),
  fromLogo: false,
});

/**
 * The CSS variables that put `accent` on a page (`mint-store.css` reads them), or none for Kasor's own gold.
 * `--token-glint` is the opposite of the ink: a fill's pressed state and sweep move toward it, away from its words.
 */
export function accentStyle(accent: PageAccent | undefined) {
  if (!accent || accent.accent === KASOR_GOLD) return undefined;
  return {
    "--token-accent": accent.accent,
    "--token-ink": accent.ink,
    "--token-text": accent.text,
    "--token-glint": accent.ink === "#000000" ? "#ffffff" : "#000000",
  } as CSSProperties;
}

/** The accent a token's page takes from its logo's RGBA pixels. */
export function logoAccent(pixels: ArrayLike<number>): PageAccent {
  // Opaque coloured pixels vote for their hue (twelve bins), weighted by how vivid they are; the winning bin's
  // average is the colour. Greys, white and black carry no hue and get no vote.
  const bins = Array.from({ length: HUES }, () => ({ weight: 0, count: 0, sum: [0, 0, 0] }));
  let opaque = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 200) continue;
    opaque++;
    const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const chroma = Math.max(...rgb) - Math.min(...rgb);
    if (chroma < MIN_CHROMA) continue;
    const bin = bins[Math.floor(hue(rgb) / (360 / HUES)) % HUES];
    bin.weight += chroma;
    bin.count++;
    for (const c of [0, 1, 2]) bin.sum[c] += rgb[c] * chroma;
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  // A colour must be a part of the logo, not a detail or a JPEG's noise on a black or white one.
  if (!best.weight || best.count < MIN_SHARE * opaque) return GOLD;
  const rgb = best.sum.map((s) => s / best.weight);
  const color = hex(rgb);
  // Too pale to read as a colour: a white with a tint (saturation, chroma over the brightest channel).
  if ((Math.max(...rgb) - Math.min(...rgb)) / Math.max(...rgb) < MIN_SATURATION) return GOLD;
  // Too dark to stand out on the page's ground: drawn as a ring or a chip it would vanish.
  if (contrast(color, PAGE_GROUND) < 3) return GOLD;
  return { accent: color, ink: ink(color), text: onGround(color), fromLogo: true };
}

/** `color`, mixed toward white in steps of 5% until it reads 4.5:1 on the page's ground. */
function onGround(color: string) {
  const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  for (let white = 0; white < 1; white += 0.05) {
    const mixed = hex(rgb.map((c) => c + (255 - c) * white));
    if (contrast(mixed, PAGE_GROUND) >= 4.5) return mixed;
  }
  return "#ffffff";
}

/**
 * Reads a logo in the browser and gives its page accent. A logo that will not load, will not decode, refuses the
 * canvas (no CORS) or takes longer than `wait` gives Kasor's gold: the page never waits on a logo for long.
 */
export async function readLogoAccent(src: string | undefined, wait = 2500): Promise<PageAccent> {
  if (!src) return GOLD;
  const late = new Promise<undefined>((done) => setTimeout(done, wait));
  const read = imageAt(src)
    .catch(() => freshImageAt(src))
    .catch(() => undefined);
  const image = await Promise.race([read, late]);
  if (!image) return GOLD;
  return logoAccentOf(image);
}

/** A loaded logo's page accent; gold when the canvas cannot read it (a logo served without CORS). */
export function logoAccentOf(image: HTMLImageElement): PageAccent {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIDE;
    const ctx = canvas.getContext("2d");
    if (!ctx) return GOLD;
    ctx.drawImage(image, 0, 0, SIDE, SIDE);
    return logoAccent(ctx.getImageData(0, 0, SIDE, SIDE).data);
  } catch {
    return GOLD;
  }
}

/** The logo is read at 32x32: enough pixels for its colours to vote, few enough to read at once. */
const SIDE = 32;

export const GOLD: PageAccent = {
  accent: KASOR_GOLD,
  ink: ink(KASOR_GOLD),
  text: KASOR_GOLD,
  fromLogo: false,
};
/** The page's ground, `--ground` in globals.css. */
const PAGE_GROUND = "#07090c";

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const HUES = 12;
const MIN_CHROMA = 40;
const MIN_SHARE = 0.05;
const MIN_SATURATION = 0.3;

function hue([r, g, b]: number[]) {
  const max = Math.max(r, g, b),
    d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
