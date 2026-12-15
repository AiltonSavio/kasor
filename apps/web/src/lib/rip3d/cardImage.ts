/** The hosts a token's logo may come from. Only the first lets a page read its pixels. */
export const TOKEN_LOGO_HOSTS = [
  "coin-images.coingecko.com",
  "assets.coingecko.com",
  "assets.geckoterminal.com",
];

/**
 * Card images and most token logos come from origins that send no CORS headers, so neither WebGL nor a canvas can
 * read them. The rip loads them through the app's own route; this decides the address and which hosts that route may
 * fetch.
 */
const HOSTS = new Set([
  "dq63y5568o1bp.cloudfront.net",
  "d1xpxki1g4htqu.cloudfront.net",
  "nft-dev.collectorcrypt.com",
  "nft.collectorcrypt.com",
  "arweave.net",
  ...TOKEN_LOGO_HOSTS,
]);

export function isAllowedCardImage(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  return HOSTS.has(u.hostname);
}

export function cardTextureSrc(imageUrl: string): string {
  if (imageUrl.startsWith("/") && !imageUrl.startsWith("//")) return imageUrl;
  return `/api/card-image?url=${encodeURIComponent(imageUrl)}`;
}

/** A token's logo at an address a canvas may read: a remote logo comes through the app's own route. */
export const readableLogo = (image: string): string =>
  image.startsWith("https://") ? cardTextureSrc(image) : image;

const warming = new Set<HTMLImageElement>();

export function warmCardImage(imageUrl: string | undefined): void {
  if (!imageUrl) return;
  void fetch(cardTextureSrc(imageUrl))
    .then((res) => res.arrayBuffer())
    .catch(() => undefined);
  if (typeof Image === "undefined") return;
  const image = new Image();
  const done = () => warming.delete(image);
  image.onload = done;
  image.onerror = done;
  warming.add(image);
  image.src = imageUrl;
}
