import { isAddress } from "@solana/kit";
import { ImageResponse } from "next/og";
import { SharePicture } from "@/components/SharePicture";
import { PICTURE, shareArtUrl } from "@/lib/sharePicture";
import { staticAssets } from "../host";
import { type Fetcher, pictureAsset } from "../previewAssets";
import { previewDeps } from "./previewDeps";
import { type PreviewDeps, readPreviewFacts } from "./previewFacts";

/** A picture that is whole is kept an hour: its address names the page's revision and the Pack it draws. */
const WHOLE = "public, max-age=3600";
/** A picture drawn without something it should have had is not kept, so the next ask tries again. */
const PARTIAL = "no-store";

/**
 * Reads an image for the picture: a path of this site's own files from the Worker's static files (or over HTTP from
 * `origin` on a Node server), anything else from the address it names.
 */
export function siteFetcher(origin: string): Fetcher {
  return (url, init) => {
    if (!url.startsWith("/")) return fetch(url, init);
    const assets = staticAssets();
    return assets
      ? assets.fetch(new Request(new URL(url, "http://assets"), init))
      : fetch(new URL(url, origin), init);
  };
}

export async function renderSharePicture(
  ask: { mint: string; pack?: string; fallback?: boolean },
  deps: PreviewDeps = previewDeps,
  fetcher: Fetcher = siteFetcher("http://localhost"),
): Promise<Response> {
  if (!isAddress(ask.mint)) return new Response(null, { status: 404 });
  let facts: Awaited<ReturnType<typeof readPreviewFacts>>;
  try {
    facts = await readPreviewFacts(ask.mint, ask.pack, deps);
  } catch {
    // A page nobody could read is not a page-less token: refuse, and let the next ask read it again.
    return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
  }
  const { token, pack, page } = facts;
  const [logo, art] = await Promise.all([
    token?.image ? pictureAsset(token.image, fetcher) : undefined,
    pack ? pictureAsset(shareArtUrl(pack.price, pack.category), fetcher) : undefined,
  ]);
  const name = page?.title || token?.name || token?.symbol || undefined;
  // Whole: the token and the Packs were read, and every image the picture draws was loaded.
  const whole = !facts.degraded && Boolean(name) && Boolean(pack) && (!token?.image || logo) && Boolean(art);
  return new ImageResponse(
    <SharePicture
      fallback={ask.fallback}
      facts={{
        ...(name ? { name } : {}),
        ...(logo ? { logo } : {}),
        ...(pack ? { pack: { name: pack.name, price: pack.price, ...(art ? { art } : {}) } } : {}),
      }}
    />,
    { ...PICTURE, headers: { "cache-control": whole ? WHOLE : PARTIAL } },
  );
}
