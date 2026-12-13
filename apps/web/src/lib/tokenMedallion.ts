import { SEAL_DISC } from "./seal";

/**
 * The foil medallion a token's logo is set in on a Pack, in the seal's 64-unit box. The ring's art covers the whole
 * box, so the mark fills the disc at every Pack size; its hole has radius `innerRadius`. The logo is cut round at
 * `logoRadius`, a little wider than the hole, so it tucks under the ring's lip with no gap, and sits on a pale foil
 * well that shows through a transparent logo. The well's light is a radial gradient centred at (`x`, `y`) of the
 * well's box, reaching `reach` of its side: the page's SVG and the opening scene's canvas both draw it from here.
 */
export const MEDALLION = {
  ringArt: "/packs/medallion-ring.webp",
  outerRadius: 32,
  innerRadius: 25.625,
  logoRadius: 26.4,
  well: { light: "#F6EBCB", shade: "#D9BC7A", x: 0.38, y: 0.32, reach: 0.75 },
} as const;

/** The plain seal: printed for a token with no logo, and wherever its logo cannot be drawn. */
export const NEUTRAL_SEAL = `${SEAL_DISC}M32 12L48 32 32 52 16 32Z`;

/** A token's mark on a Pack: its logo in the medallion, with the plain seal behind it as the fallback. */
export const tokenSeal = (image?: string) => ({ path: NEUTRAL_SEAL, image });
