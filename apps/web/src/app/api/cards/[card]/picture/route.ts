import { cardPicture } from "@/server/cardData";
import { cardRouteGate } from "@/server/cardRouteGate";

export const dynamic = "force-dynamic";

/** The address of a Card's picture on Collector Crypt's CDN, from its record alone. */
export async function GET(request: Request, { params }: { params: Promise<{ card: string }> }) {
  const refused = cardRouteGate(request);
  if (refused) return refused;
  const { card } = await params;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(card))
    return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ imageUrl: await cardPicture(card) });
}
