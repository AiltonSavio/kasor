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

export function cardTextureSrc(imageUrl: string): string {
  if (imageUrl.startsWith("/") && !imageUrl.startsWith("//")) return imageUrl;
  return `/api/card-image?url=${encodeURIComponent(imageUrl)}`;
}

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
