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

/** Every price that has its own art, cheapest first. */
const ART_PRICES = Object.keys(PACK_ART)
  .map(Number)
  .sort((a, b) => a - b);

/**
 * The pouch a price wears: its own, else the one of the nearest price at or below it (a $2,500 pack wears the $1,000 pouch), and
 * the cheapest pouch below the cheapest price. No pack falls back to the CSS ticket; that stays only for an image that fails.
 */
const pouchFor = (price: number): PackArtEntry => {
  const at = [...ART_PRICES].reverse().find((p) => p <= price) ?? ART_PRICES[0];
  return PACK_ART[at ?? 25] as PackArtEntry;
};

export const packArtFor = (price: number): string => pouchFor(price).src;

/** The lettering's ink and the shadow that lifts it off the foil: the pouch's own. */
export const packInkFor = (price: number): { ink: string; shadow: string } => pouchFor(price);

/** Every price that has its own art. */
export const PACK_ART_PRICES: readonly number[] = Object.keys(PACK_ART).map(Number);
