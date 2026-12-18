import { pouchPriceFor } from "./pouches";

/** The box every Pack face is drawn in. */
export const PACK_W = 600;
export const PACK_H = 1000;

/** The empty disc on a Pouch's art where the token's logo goes. */
export const TOKEN_DISC = { cx: PACK_W / 2, cy: 497, r: 131 } as const;

/** The disc as fractions of the art's width and height, for a place that lays the logo over the art in CSS or a picture. */
export const DISC = {
  x: TOKEN_DISC.cx / PACK_W,
  y: TOKEN_DISC.cy / PACK_H,
  r: TOKEN_DISC.r / PACK_W,
} as const;

/** The categories that have art of their own; any other is drawn in the Mixed Pouch. */
export const SCENE_CATEGORIES: readonly string[] = [
  "pokemon",
  "onepiece",
  "baseball",
  "football",
  "basketball",
  "riftbound",
  "mixed",
  "soccer",
  "sports",
  "lorcana",
  "dragonball",
  "anime",
];

/** A Pouch's art, by the price band and the category's id, with no knowledge of the Packs themselves. */
export const pouchArtPath = (price: number, categoryId: string) =>
  `/packs/token/${SCENE_CATEGORIES.includes(categoryId) ? categoryId : "mixed"}-${pouchPriceFor(price)}.webp`;
