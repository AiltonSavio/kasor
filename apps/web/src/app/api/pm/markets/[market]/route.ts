import { NETWORK } from "@/lib/config";
import { ruleFor } from "@/lib/pm/rules";
import { offeredMarket } from "@/server/offeredMarket";

/** One market's own screen (ticket 99): a market the list offers (open) or one that has ended (closed), with its rule. */
export async function GET(_request: Request, { params }: { params: Promise<{ market: string }> }) {
  const { market: address } = await params;
  try {
    const found = await offeredMarket(address);
    if (!found) return Response.json({ error: "No such market." }, { status: 404 });
    const rule = ruleFor(found.market.title, NETWORK);
    return Response.json(
      { market: rule ? { ...found.market, rule } : found.market, open: found.open },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "The market could not be read." }, { status: 503 });
  }
}
