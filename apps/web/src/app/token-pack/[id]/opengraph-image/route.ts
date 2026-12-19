import { publishedPage } from "@/server/tokenPack/published";
import { renderSharePicture, siteFetcher } from "@/server/tokenPack/sharePicture";

export const dynamic = "force-dynamic";

/**
 * The picture address old shared links carry: the same picture as the token page's own, for the page this names. Its
 * address names no revision, so it is never kept: an edit to the page would not change it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const page = await publishedPage((await params).id);
  if (!page) return new Response(null, { status: 404 });
  const { searchParams, origin } = new URL(request.url);
  return renderSharePicture(
    { mint: page.draft.mint, pack: searchParams.get("pack") ?? undefined },
    undefined,
    siteFetcher(origin),
  );
}
