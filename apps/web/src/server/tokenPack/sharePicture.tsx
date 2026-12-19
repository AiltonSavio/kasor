import { isAddress } from "@solana/kit";
import { ImageResponse } from "next/og";
import { SharePicture } from "@/components/SharePicture";
import { PICTURE, PICTURE_TYPE, shareArtUrl } from "@/lib/sharePicture";
import { staticAssets } from "../host";
import { pngToJpeg } from "../pictureJpeg";
import { type Fetcher, pictureAsset } from "../previewAssets";
import { previewDeps } from "./previewDeps";
import { type PreviewDeps, readPreviewFacts } from "./previewFacts";

/**
 * A picture that is whole is kept a day. What it draws cannot go stale sooner: the page's title and its Packs change only
 * with its revision, which is in the address; the Pack's name and price are fixed by the code in the address; the
 * token's name and logo rarely change; and it draws no market price.
 */
const WHOLE = "public, max-age=86400";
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

/**
 * The picture for `mint`, opening on Pack `pack`. `v` is the page revision its address names: a picture is whole only
 * when the page is at that revision and the Pack drawn is the one asked for, so no address is ever filled with a
 * picture of another page or Pack.
 */
export async function renderSharePicture(
  ask: { mint: string; pack?: string; v?: string; fallback?: boolean },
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
  // Whole: the token and the Packs were read, every image the picture draws was loaded, and it is what its address names.
  const named = ask.v === String(page?.revision ?? 0) && (!ask.pack || pack?.code === ask.pack);
  const whole =
    named && !facts.degraded && Boolean(name) && Boolean(pack) && (!token?.image || logo) && Boolean(art);
  const png = new ImageResponse(
    <SharePicture
      fallback={ask.fallback}
      facts={{
        ...(name ? { name } : {}),
        ...(logo ? { logo } : {}),
        ...(pack ? { pack: { name: pack.name, price: pack.price, ...(art ? { art } : {}) } } : {}),
      }}
    />,
    PICTURE,
  );
  // The renderer writes only PNG, about 600 KB for this picture; chat apps drop a picture that large or slow.
  const jpeg = await pngToJpeg(new Uint8Array(await png.arrayBuffer()));
  return new Response(jpeg, {
    headers: { "content-type": PICTURE_TYPE, "cache-control": whole ? WHOLE : PARTIAL },
  });
}
