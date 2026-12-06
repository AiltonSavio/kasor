import { cardPictureRead } from "@/server/cardData";
import { cardRouteGate } from "@/server/cardRouteGate";
import { publicJson } from "@/server/publicCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ card: string }> }) {
  const refused = cardRouteGate(request);
  if (refused) return refused;
  const { card } = await params;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(card))
    return Response.json({ error: "Not found" }, { status: 404, headers: { "cache-control": "no-store" } });
  const { imageUrl, seconds } = await cardPictureRead(card);
  return publicJson({ imageUrl }, seconds);
}
