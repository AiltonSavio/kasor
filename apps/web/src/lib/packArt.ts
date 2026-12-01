/**
 * The art a pack wears: its price's pouch (`./pouches`). A category with a scene of its own (round 29) wears the same pouch
 * with its oval engraved by Astra and printed in the pouch's ink: `public/packs/scene/<category>-<pouch price>.webp`,
 * written by `design/round-29-illustrated-ovals/bake-all.sh` for every pouch. Each Pokémon price has its own scene
 * (ticket 70); the bake picks which scene goes in which pouch.
 */
import { CATEGORIES, MIXED } from "./packs";
import { atOrBelow, POUCH_PRICES, pouchFor } from "./pouches";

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

/** The pouch a pack wears: its category's scene printed in that pouch, else the pouch's own engraving. */
export const packArtFor = (price: number, category?: string): string => {
  const id = [...CATEGORIES, MIXED].find((c) => c.label === category)?.id;
  if (!id || !SCENE_CATEGORIES.includes(id)) return pouchFor(price).src;
  return `/packs/scene/${id}-${atOrBelow(POUCH_PRICES, price)}.webp`;
};

/** The lettering's ink and the shadow that lifts it off the foil: the pouch's own. */
export const packInkFor = (price: number): { ink: string; shadow: string } => {
  const { ink, shadow } = pouchFor(price);
  return { ink, shadow };
};

/** Every price that has its own pouch. */
export const PACK_ART_PRICES: readonly number[] = POUCH_PRICES;
