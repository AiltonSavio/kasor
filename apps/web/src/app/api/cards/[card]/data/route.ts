import { cardDetailsRead } from "@/server/cardData";
import { cardRouteGate } from "@/server/cardRouteGate";
import { publicJson } from "@/server/publicCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ card: string }> }) {
  const refused = cardRouteGate(request);
  if (refused) return refused;
  const { card } = await params;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(card))
    return Response.json({ error: "Not found" }, { status: 404, headers: { "cache-control": "no-store" } });
  const { details, seconds } = await cardDetailsRead(card);
  // Unread is not "no facts": the screen keeps what it shows and asks again.
  if (!details)
    return Response.json(
      { error: "The Card's record could not be read" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  return publicJson(details, seconds);
}
