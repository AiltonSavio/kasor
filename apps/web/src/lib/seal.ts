/**
 * The Kasor seal: a solid scalloped badge with a serif K. One geometry, in a 64 x 64 view, draws every use of it: the
 * brand SVGs and icons (`scripts/brand-seal.ts` writes them), the header, the mark on each pack in the page and on the
 * 3D pack's texture.
 */
export const SEAL_VIEW = 64;

/**
 * The K of Playfair Display at weight 700, overlaps removed, 33 units tall and centred in the view
 * (`design/round-22-logo/svg/extract-k.py`). Playfair Display: Copyright 2017 The Playfair Display Project Authors,
 * SIL Open Font License 1.1; the outline is used as artwork, the font itself is not shipped.
 */
export const SEAL_K =
  "M46.45 15.5V16.39Q44.96 16.71 43.26 17.69Q41.56 18.67 39.69 20.86L33.86 27.81L44.72 44.72Q45.38 45.8 46.12 46.45Q46.87 47.1 48.08 47.57V48.5Q46.45 48.41 44.44 48.38Q42.44 48.36 40.81 48.36Q39.83 48.36 38.43 48.38Q37.03 48.41 34.89 48.5V47.57Q36.8 47.47 37.2 47.03Q37.59 46.59 36.85 45.47L30.09 34.52Q29.44 33.44 28.92 32.91Q28.41 32.37 27.9 32.14Q27.43 31.95 26.83 31.91V43.56Q26.83 45.24 27.08 46.08Q27.34 46.92 28.08 47.19Q28.83 47.47 30.32 47.57V48.5Q29.06 48.41 27.15 48.38Q25.24 48.36 23.28 48.36Q21.05 48.36 19.07 48.38Q17.08 48.41 15.92 48.5V47.57Q17.41 47.47 18.16 47.19Q18.9 46.92 19.16 46.08Q19.42 45.24 19.42 43.56V20.44Q19.42 18.72 19.16 17.9Q18.9 17.08 18.13 16.78Q17.36 16.48 15.92 16.43V15.5Q17.08 15.55 19.07 15.59Q21.05 15.64 23.28 15.64Q25.24 15.64 27.15 15.59Q29.06 15.55 30.32 15.5V16.43Q28.83 16.48 28.06 16.78Q27.29 17.08 27.06 17.9Q26.83 18.72 26.83 20.44V30.93Q28.69 30.79 30.18 29.81Q31.81 28.74 33.72 26.55L36.47 23.24Q38.25 21.14 38.55 19.62Q38.85 18.11 37.94 17.27Q37.03 16.43 35.17 16.39V15.5Q36.33 15.55 37.38 15.57Q38.43 15.59 39.57 15.62Q40.72 15.64 42.07 15.64Q43.42 15.64 44.51 15.59Q45.61 15.55 46.45 15.5Z";

/** How many scallops the edge has: picked against 14 and 18 at 16 px (round 22). */
export const SEAL_SCALLOPS = 16;

const round = (v: number) => Number(v.toFixed(2));

/**
 * A scalloped edge: `n` equal arcs bulging outward between points on a circle of radius `inner`, each arc reaching out to
 * `outer` at its middle. A closed path in the 64 x 64 view.
 */
export function scallopPath(n = SEAL_SCALLOPS, inner = 30.2, outer = 31.8, cx = 32, cy = 32): string {
  const half = Math.PI / n;
  const chord = 2 * inner * Math.sin(half);
  const sagitta = outer - inner * Math.cos(half);
  const radius = round((chord * chord) / 4 / (2 * sagitta) + sagitta / 2);
  const point = (i: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return `${round(cx + inner * Math.cos(a))} ${round(cy + inner * Math.sin(a))}`;
  };
  let d = `M${point(0)}`;
  for (let i = 1; i <= n; i++) d += `A${radius} ${radius} 0 0 1 ${point(i)}`;
  return `${d}Z`;
}

export const SEAL_EDGE = scallopPath();

export const SEAL_COLOURS = {
  brass: "#C9A55C",
  paleBrass: "#E6C98A",
  ink: "#1A1409",
  ivory: "#F4EFE6",
} as const;

/** The seal with its K knocked out, as one path for `fill-rule: evenodd`: the surface behind shows through the K. */
export const SEAL_KNOCKOUT = `${SEAL_EDGE}${SEAL_K}`;

/**
 * The seal as a standalone SVG document. With `k`, a two-colour seal (the K in that colour); without, one colour with
 * the K knocked out.
 */
export function sealSvg(seal: string, k?: string): string {
  const body = k
    ? `<path fill="${seal}" d="${SEAL_EDGE}"/><path fill="${k}" d="${SEAL_K}"/>`
    : `<path fill="${seal}" fill-rule="evenodd" d="${SEAL_KNOCKOUT}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SEAL_VIEW} ${SEAL_VIEW}" role="img" aria-label="Kasor"><title>Kasor</title>${body}</svg>\n`;
}

/**
 * The seal on a square of the page's near-black, with a margin: the opaque icons a home screen shows. Android crops a
 * maskable icon to any shape inside the middle 80% circle, so its margin (16) keeps the seal's scallops well inside that.
 */
export function sealTileSvg(pad = 8): string {
  const side = SEAL_VIEW + 2 * pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}"><rect width="${side}" height="${side}" fill="#07090C"/><g transform="translate(${pad} ${pad})"><path fill="${SEAL_COLOURS.brass}" d="${SEAL_EDGE}"/><path fill="${SEAL_COLOURS.ink}" d="${SEAL_K}"/></g></svg>\n`;
}

/** Every SVG file of the brand, by its path under apps/web, as `scripts/brand-seal.ts` writes it. */
export const BRAND_FILES: Record<string, string> = {
  "src/app/icon.svg": sealSvg(SEAL_COLOURS.brass, SEAL_COLOURS.ink),
  "public/brand/kasor-seal.svg": sealSvg(SEAL_COLOURS.brass, SEAL_COLOURS.ink),
  "public/brand/kasor-seal-pale.svg": sealSvg(SEAL_COLOURS.paleBrass, SEAL_COLOURS.ink),
  "public/brand/kasor-seal-brass.svg": sealSvg(SEAL_COLOURS.brass),
  "public/brand/kasor-seal-ivory.svg": sealSvg(SEAL_COLOURS.ivory),
};
