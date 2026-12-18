import { pictureLayout, renderSharePicture, siteFetcher } from "@/server/tokenPack/sharePicture";

export const dynamic = "force-dynamic";

/** The picture a shared token link shows: the token's logo and name and the Pack it opens on. */
export async function GET(request: Request, { params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  const { searchParams, origin } = new URL(request.url);
  return renderSharePicture(
    { mint, pack: searchParams.get("pack") ?? undefined, layout: pictureLayout(searchParams.get("layout")) },
    undefined,
    siteFetcher(origin),
  );
}
