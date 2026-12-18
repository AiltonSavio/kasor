import { pouchArtUrl } from "./pouchFace";

/** The link preview's picture: Telegram's, X's and Discord's card size. */
export const PICTURE = { width: 1200, height: 630 } as const;

/** The three ways the picture can be drawn; the route serves the first unless the address names another. */
export const LAYOUTS = ["hero", "seal", "logo"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const DEFAULT_LAYOUT: Layout = "hero";

/**
 * The Pack's art as a PNG: the picture's renderer cannot decode the WebP the app serves. The copies are made by
 * `scripts/share-pack-art.mjs`.
 */
export const shareArtUrl = (price: number, category?: string) =>
  pouchArtUrl(price, category)
    .replace("/packs/token/", "/packs/share/")
    .replace(/\.webp$/, ".png");
