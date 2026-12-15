import { SEAL_DISC } from "./seal";

/**
 * The pale foil well a token's logo sits on in the circle on the back of the opening scene's Pack: it shows through
 * a transparent logo. Its light is a radial gradient centred at (`x`, `y`) of the well's box, reaching `reach` of
 * its side.
 */
export const MEDALLION = {
  well: { light: "#F6EBCB", shade: "#D9BC7A", x: 0.38, y: 0.32, reach: 0.75 },
} as const;

/** The plain seal: printed for a token with no logo, and wherever its logo cannot be drawn. */
export const NEUTRAL_SEAL = `${SEAL_DISC}M32 12L48 32 32 52 16 32Z`;

/** A token's mark on a Pack: its logo and name for the token's Pack, with the plain seal as the fallback. */
export function tokenSeal(image?: string, name?: string, design?: { logo: string; title: string }) {
  return { sealPath: NEUTRAL_SEAL, sealImage: design?.logo || image, sealName: design?.title.trim() || name };
}
