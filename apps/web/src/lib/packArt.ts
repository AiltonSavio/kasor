/**
 * The art for the prices that have it (`public/packs/`, round 19's engraved packs), with the ink its lettering is set
 * in: the engraving's own ink on the bright foils, ivory or brass on the dark ones. Other prices get the CSS pack.
 */
type PackArtEntry = { src: string; ink: string; shadow: string };

const ON_BRIGHT = "rgb(255 255 255 / 0.55)";
const ON_DARK = "rgb(7 9 12 / 0.8)";

const PACK_ART: Record<number, PackArtEntry> = {
  25: { src: "/packs/pack-25.webp", ink: "#1E4A34", shadow: ON_BRIGHT },
  50: { src: "/packs/pack-50.webp", ink: "#3D220B", shadow: ON_BRIGHT },
  100: { src: "/packs/pack-100.webp", ink: "#182A60", shadow: ON_BRIGHT },
  250: { src: "/packs/pack-250.webp", ink: "#F4EFE6", shadow: ON_DARK },
  1000: { src: "/packs/pack-1000.webp", ink: "#E6C98A", shadow: ON_DARK },
};

/** The production pouch for a price (`pouchFor` in packEngrave picks the emptied or blank one when a build draws its centre). */
export const packArtFor = (price: number): string | undefined => PACK_ART[price]?.src;

/** The lettering's ink and the shadow that lifts it off the foil; ivory on a dark shadow where a price has no art. */
export const packInkFor = (price: number): { ink: string; shadow: string } =>
  PACK_ART[price] ?? { ink: "#F4EFE6", shadow: ON_DARK };

/** Every price that has its own art. */
export const PACK_ART_PRICES: readonly number[] = Object.keys(PACK_ART).map(Number);
