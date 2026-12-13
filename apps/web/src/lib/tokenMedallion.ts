import { SEAL_DISC } from "./seal";

/**
 * The foil medallion a token's logo is set in on a Pack (Ailton's pick C, 2026-12-13), in the seal's 64-unit box.
 * The ring's art covers the whole box, so the mark fills the disc at every Pack size; its hole has radius `inner`.
 * The logo is cut round at `logo`, a little wider than the hole, so it tucks under the ring's lip with no gap, and
 * sits on a pale foil `well` that shows through a transparent logo.
 */
export const MEDALLION = {
  ring: "/packs/medallion-ring.webp",
  outer: 32,
  inner: 25.625,
  logo: 26.4,
  well: ["#F6EBCB", "#D9BC7A"],
} as const;

/** The plain seal: printed for a token with no logo, and wherever its logo cannot be drawn. */
export const NEUTRAL_SEAL = `${SEAL_DISC}M32 12L48 32 32 52 16 32Z`;

/** A token's mark on a Pack: its logo in the medallion, with the plain seal behind it as the fallback. */
export const tokenSeal = (image?: string) => ({ path: NEUTRAL_SEAL, image });
