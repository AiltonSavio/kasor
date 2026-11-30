/**
 * The art for the prices that have it (`public/packs/`, round 19's engraved packs), with the ink its lettering is set
 * in: the engraving's own ink on the bright foils, ivory or brass on the dark ones. Other prices get the CSS pack.
 *
 * A category with a scene of its own (round 29) wears the same pouch with its oval engraved by Astra and printed in the
 * pouch's ink: `public/packs/scene/<category>-<scene price>.webp`, written by `design/round-29-illustrated-ovals/bake-all.sh`.
 */
import { CATEGORIES, MIXED } from "./packs";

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

/** The nearest of `prices` (cheapest first) at or below `price`, and the cheapest below the cheapest. */
const atOrBelow = (prices: readonly number[], price: number): number =>
  [...prices].reverse().find((p) => p <= price) ?? prices[0] ?? 25;

/**
 * The pouch a price wears: its own, else the one of the nearest price at or below it (a $2,500 pack wears the $1,000 pouch), and
 * the cheapest pouch below the cheapest price. No pack falls back to the CSS ticket; that stays only for an image that fails.
 */
const pouchFor = (price: number): PackArtEntry => PACK_ART[atOrBelow(ART_PRICES, price)] as PackArtEntry;

/** The categories whose packs show their engraved scene in the oval. */
export const SCENE_CATEGORIES: readonly string[] = [
  "pokemon",
  "onepiece",
  "baseball",
  "football",
  "basketball",
  "riftbound",
  "mixed",
];

/**
 * The prices a category has a scene of its own at, cheapest first: by default one per pouch, all of them the category's one
 * scene. Every Pokémon price has its own (ticket 70). `bake-all.sh` prints each in the pouch of its price, or of the nearest
 * price below, so a list here must hold every pouch price for the scene's pouch to match the lettering's ink.
 */
const SCENE_PRICES: Record<string, readonly number[]> = {
  pokemon: [25, 50, 100, 250, 500, 1000, 2500, 5000],
};

/** The pouch a pack wears: its category's scene printed in that pouch, else the pouch's own engraving. */
export const packArtFor = (price: number, category?: string): string => {
  const id = [...CATEGORIES, MIXED].find((c) => c.label === category)?.id;
  if (!id || !SCENE_CATEGORIES.includes(id)) return pouchFor(price).src;
  return `/packs/scene/${id}-${atOrBelow(SCENE_PRICES[id] ?? ART_PRICES, price)}.webp`;
};

/** The lettering's ink and the shadow that lifts it off the foil: the pouch's own. */
export const packInkFor = (price: number): { ink: string; shadow: string } => pouchFor(price);

/** Every price that has its own art. */
export const PACK_ART_PRICES: readonly number[] = Object.keys(PACK_ART).map(Number);
