import { cardTextureSrc } from "./rip3d/cardImage";
import {
  drawShareCard,
  SHARE_HEIGHT,
  SHARE_WIDTH,
  type ShareCardContent,
  type ShareFonts,
} from "./shareCard";

/** The address a shared post links to: the public one once it is set at build time (ticket 25), else this page's own. */
export function shareSite(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? window.location.origin;
}

/** The Kasor seal in the card's footer. */
const SEAL = "/brand/kasor-seal.svg";

/** An image from our own origin, so drawing it leaves the canvas readable; none when it does not load. */
function loadImage(src: string | undefined): Promise<HTMLImageElement | undefined> {
  if (!src) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(undefined);
    img.src = src;
  });
}

/** The page's own typefaces (next/font names them), loaded before they are drawn. */
async function pageFonts(): Promise<ShareFonts | undefined> {
  const style = getComputedStyle(document.body);
  const sans = style.getPropertyValue("--font-sans").trim();
  const serif = style.getPropertyValue("--font-serif").trim();
  if (!sans || !serif) return undefined;
  const fonts = { sans: `${sans}, system-ui, sans-serif`, serif: `${serif}, Georgia, serif` };
  await Promise.all([
    document.fonts.load(`800 124px ${fonts.sans}`),
    document.fonts.load(`700 52px ${fonts.sans}`),
    document.fonts.load(`500 30px ${fonts.sans}`),
    document.fonts.load(`46px ${fonts.serif}`),
  ]).catch(() => undefined);
  return fonts;
}

/** A Rip + Trade card as a PNG, drawn in this browser. The Card's picture comes through our own route. */
export async function renderShareImage(
  content: ShareCardContent,
  input: { imageUrl?: string },
): Promise<Blob> {
  const [art, seal, fonts] = await Promise.all([
    loadImage(input.imageUrl && cardTextureSrc(input.imageUrl)),
    loadImage(SEAL),
    pageFonts(),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_WIDTH;
  canvas.height = SHARE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot make images");
  drawShareCard(ctx, content, { date: new Date(), art, seal, fonts });
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image was empty"))), "image/png"),
  );
}
