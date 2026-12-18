import { renderSharePicture, siteFetcher } from "@/server/tokenPack/sharePicture";

export const dynamic = "force-dynamic";

/** The picture's fallback (Kasor's mark, no token) for any token and Pack, so the dev page can show it beside the real one. */
export async function GET(request: Request) {
  if (process.env.NODE_ENV === "production") return new Response(null, { status: 404 });
  const { searchParams, origin } = new URL(request.url);
  return renderSharePicture(
    { mint: searchParams.get("mint") ?? "", pack: searchParams.get("pack") ?? undefined, fallback: true },
    undefined,
    siteFetcher(origin),
  );
}
