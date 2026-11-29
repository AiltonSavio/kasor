import { cardPicture } from "@/server/cardData";

export const dynamic = "force-dynamic";

/** The address of a Card's picture on Collector Crypt's CDN, from its record alone. */
export async function GET(_request: Request, { params }: { params: Promise<{ card: string }> }) {
  const { card } = await params;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(card))
    return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ imageUrl: await cardPicture(card) });
}
