import { pouchArtUrl } from "./pouchFace";

/** The link preview's picture: Telegram's, X's and Discord's card size. */
export const PICTURE = { width: 1200, height: 630 } as const;
/** The picture is sent as a JPEG: a PNG of the Pouch art is about 600 KB, too much for WhatsApp to show. */
export const PICTURE_TYPE = "image/jpeg";

/**
 * The Pack's art as a PNG: the picture's renderer cannot decode the WebP the app serves. The copies are made by
 * `scripts/share-pack-art.mjs`.
 */
export const shareArtUrl = (price: number, category?: string) =>
  pouchArtUrl(price, category)
    .replace("/packs/token/", "/packs/share/")
    .replace(/\.webp$/, ".png");
