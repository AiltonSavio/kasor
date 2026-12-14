import { imageAt, ink, logoAccentOf } from "@/lib/tokenAccent";

export { imageAt, ink };

/** The accent a page starts from when its token's logo gives none: one of four, by its mint. */
export const paletteFor = (mint: string) =>
  ["#e5bc73", "#6ee7cf", "#a9a2ff", "#ff9774"][Number.parseInt(mint.slice(0, 4), 36) % 4] as string;

/** The page's dark ground, tinted by its accent. */
export const groundFor = (color: string) =>
  `#${[1, 3, 5].map((i) => (9 + Math.round(Number.parseInt(color.slice(i, i + 2), 16) * 0.07)).toString(16).padStart(2, "0")).join("")}`;

/** The colour the creator's editor proposes from a logo: the page accent's rule, or none when it falls back. */
export function logoColor(image: HTMLImageElement) {
  const accent = logoAccentOf(image);
  return accent.fromLogo ? accent.accent : undefined;
}

// Draw inside the oval. PackFace and Rip3D still print the seal, franchise and price.
export type Finish = "Foil" | "Poster" | "Classic";
export type PouchDesign = {
  finish: Finish;
  ground: string;
  color: string;
  title: string;
  mark?: string;
  wrapper: string;
};
export async function decorate(
  base: string,
  { color: accent, title, mark: logo, wrapper, finish, ground }: PouchDesign,
) {
  const [foil, mark, scene] = await Promise.all([
    imageAt(base).catch(() => undefined),
    logo ? imageAt(logo).catch(() => undefined) : undefined,
    wrapper ? imageAt(wrapper) : undefined,
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 1000;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error();
  if (foil) ctx.drawImage(foil, 0, 0, 600, 1000);
  else {
    ctx.fillStyle = "#26364d";
    ctx.fillRect(0, 0, 600, 1000);
  }
  if (finish !== "Classic" && foil) {
    // Keep the foil highlights, engraved border and transparent crimped edges.
    ctx.save();
    ctx.globalCompositeOperation = "color";
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 600, 1000);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(foil, 0, 0, 600, 1000);
    ctx.restore();
  }
  const poster = finish === "Poster";
  const [width, height, centerY] = poster ? [432, 460, 500] : [440, 202, 506];
  ctx.save();
  ctx.beginPath();
  if (poster) ctx.roundRect(300 - width / 2, centerY - height / 2, width, height, 30);
  else ctx.ellipse(300, centerY, width / 2, height / 2, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = ground;
  ctx.fillRect(0, 250, 600, 500);
  const art = scene ?? (poster ? foil : undefined);
  if (art) {
    const scale = Math.max(width / art.width, height / art.height);
    const w = art.width * scale,
      h = art.height * scale;
    ctx.drawImage(art, 300 - w / 2, centerY - h / 2, w, h);
  }
  ctx.restore();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(300, 506, 88, 0, 2 * Math.PI);
  ctx.fill();
  ctx.textAlign = "center";
  if (mark) {
    ctx.save();
    ctx.clip();
    const side = Math.min(mark.width, mark.height);
    ctx.drawImage(mark, (mark.width - side) / 2, (mark.height - side) / 2, side, side, 212, 418, 176, 176);
    ctx.restore();
  } else {
    ctx.fillStyle = ink(accent);
    ctx.font = "bold 96px serif";
    ctx.fillText(Array.from(title)[0], 300, 538);
  }
  return canvas.toDataURL("image/webp", 0.94);
}
