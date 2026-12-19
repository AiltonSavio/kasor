import { imageAt, ink, logoAccentOf } from "@/lib/tokenAccent";

export { imageAt, ink };

/** The page's dark ground, tinted by its accent. */
export const groundFor = (color: string) =>
  `#${[1, 3, 5].map((i) => (9 + Math.round(Number.parseInt(color.slice(i, i + 2), 16) * 0.07)).toString(16).padStart(2, "0")).join("")}`;

/** The colour the creator's editor proposes from a logo: the page accent's rule, or none when it falls back. */
export function logoColor(image: HTMLImageElement) {
  const accent = logoAccentOf(image);
  return accent.fromLogo ? accent.accent : undefined;
}
