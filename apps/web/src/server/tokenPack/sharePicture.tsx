import { isAddress } from "@solana/kit";
import { ImageResponse } from "next/og";
import { SharePicture } from "@/components/SharePicture";
import { DEFAULT_LAYOUT, LAYOUTS, type Layout, PICTURE, shareArtUrl } from "@/lib/sharePicture";
import { staticAssets } from "../host";
import { pictureAsset } from "../previewAssets";
import { previewDeps } from "./previewDeps";
import { type PreviewDeps, readPreviewFacts } from "./previewFacts";

/** A picture that is whole is kept an hour: its address names the page's revision and the Pack it draws. */
const WHOLE = "public, max-age=3600";
/** A picture drawn without something it should have had is kept a minute, so the next ask tries again. */
const PARTIAL = "public, max-age=60";

export const pictureLayout = (asked: string | null): Layout | "fallback" =>
  asked === "fallback" ? asked : (LAYOUTS.find((layout) => layout === asked) ?? DEFAULT_LAYOUT);

/**
 * Reads an image for the picture: a path of this site's own files from the Worker's static files (or over HTTP from
 * `origin` on a Node server), anything else from the address it names.
 */
export function siteFetcher(origin: string) {
  return (url: string): Promise<Response> => {
    if (!url.startsWith("/")) return fetch(url);
    const assets = staticAssets();
    return assets ? assets.fetch(new Request(new URL(url, "http://assets"))) : fetch(new URL(url, origin));
  };
}

export async function renderSharePicture(
  ask: { mint: string; pack?: string; layout?: Layout | "fallback" },
  deps: PreviewDeps = previewDeps,
  fetcher: (url: string) => Promise<Response> = siteFetcher("http://localhost"),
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
  const whole = Boolean(name) && (!token?.image || logo) && (!pack || art);
  return new ImageResponse(
    <SharePicture
      layout={ask.layout}
      facts={{
        ...(name ? { name } : {}),
        ...(logo ? { logo } : {}),
        ...(pack ? { pack: { name: pack.name, price: pack.price, ...(art ? { art } : {}) } } : {}),
      }}
    />,
    { ...PICTURE, headers: { "cache-control": whole ? WHOLE : PARTIAL } },
  );
}
