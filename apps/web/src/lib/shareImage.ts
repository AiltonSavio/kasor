import { cardTextureSrc } from "./rip3d/cardImage";
import { drawShareCard, SHARE_HEIGHT, SHARE_WIDTH, type ShareFonts, type ShareLines } from "./shareCard";

/** The address a shared card names: the public one once it is set at build time (ticket 25), else this page's own. */
export function shareSite(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? window.location.origin;
}

/** The Card's picture through our own route, so drawing it leaves the canvas readable; none when it does not load. */
function loadArt(imageUrl: string | undefined): Promise<HTMLImageElement | undefined> {
  if (!imageUrl) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(undefined);
    img.src = cardTextureSrc(imageUrl);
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
    document.fonts.load(`700 26px ${fonts.sans}`),
    document.fonts.load(`72px ${fonts.serif}`),
  ]).catch(() => undefined);
  return fonts;
}

/** A Rip + Trade card as a PNG, drawn in this browser. */
export async function renderShareImage(
  lines: ShareLines,
  input: { imageUrl?: string; site: string },
): Promise<Blob> {
  const [art, fonts] = await Promise.all([loadArt(input.imageUrl), pageFonts()]);
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_WIDTH;
  canvas.height = SHARE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot make images");
  drawShareCard(ctx, lines, { site: new URL(input.site).host, art, fonts });
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image was empty"))), "image/png"),
  );
}
