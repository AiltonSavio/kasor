/**
 * Card images come from another origin that sends no CORS headers, so WebGL cannot use them as a texture. The rip loads
 * them through the app's own route; this decides the address and which hosts that route may fetch.
 */
const HOSTS = new Set([
  "dq63y5568o1bp.cloudfront.net",
  "d1xpxki1g4htqu.cloudfront.net",
  "nft-dev.collectorcrypt.com",
  "nft.collectorcrypt.com",
  "arweave.net",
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

/** The address WebGL may load: the app's own files as they are, anything else through `/api/card-image`. */
export function cardTextureSrc(imageUrl: string): string {
  if (imageUrl.startsWith("/") && !imageUrl.startsWith("//")) return imageUrl;
  return `/api/card-image?url=${encodeURIComponent(imageUrl)}`;
}

/** Images being warmed, held until they have loaded: an image nothing refers to may be dropped before it finishes. */
const warming = new Set<HTMLImageElement>();

/**
 * Fetches a Card's image into the browser's cache, both ways it is about to be asked for: through our own route, which the
 * rip's texture reads (marked immutable for a day), and from the image host itself, which the slab on the Card's screen
 * reads. Both then come from the cache instead of waiting on the image host one after the other. Never throws.
 */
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
