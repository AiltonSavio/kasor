import { isAllowedCardImage } from "@/lib/rip3d/cardImage";

// A Card's image on our own origin, so WebGL may use it as a texture (the image host sends no CORS headers). Only
// https images from the hosts in `isAllowedCardImage`, every redirect checked again, no more than 4 MB.
const MAX_BYTES = 4_000_000;
const MAX_HOPS = 3;

const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

export async function GET(request: Request) {
  let url = new URL(request.url).searchParams.get("url") ?? "";
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!isAllowedCardImage(url)) return notFound();
    const upstream = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) }).catch(
      () => undefined,
    );
    if (!upstream) return Response.json({ error: "Image unavailable" }, { status: 502 });
    if (upstream.status >= 300 && upstream.status < 400) {
      const next = upstream.headers.get("location");
      if (!next) return notFound();
      url = new URL(next, url).href;
      continue;
    }
    const type = upstream.headers.get("content-type") ?? "";
    if (!upstream.ok || !type.startsWith("image/")) return notFound();
    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return notFound();
    return new Response(bytes, {
      headers: { "content-type": type, "cache-control": "public, max-age=86400, immutable" },
    });
  }
  return notFound();
}
