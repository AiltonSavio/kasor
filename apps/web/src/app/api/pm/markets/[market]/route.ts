import { NETWORK } from "@/lib/config";
import { marketRule } from "@/lib/pm/events";
import { isWorldAddress } from "@/lib/pm/outside";
import { offeredMarket } from "@/server/offeredMarket";
import { publicJson } from "@/server/publicCache";
import { loadWorldMarkets } from "@/server/worldSource";

export async function GET(_request: Request, { params }: { params: Promise<{ market: string }> }) {
  const { market: address } = await params;
  try {
    if (isWorldAddress(address)) {
      const world =
        NETWORK === "devnet" ? (await loadWorldMarkets()).find((m) => m.market === address) : undefined;
      if (!world)
        return Response.json(
          { error: "No such market." },
          { status: 404, headers: { "cache-control": "no-store" } },
        );
      return Response.json({ market: world, open: true }, { headers: { "cache-control": "no-store" } });
    }
    const found = await offeredMarket(address);
    if (!found)
      return Response.json(
        { error: "No such market." },
        { status: 404, headers: { "cache-control": "no-store" } },
      );
    const rule = marketRule(found.market, NETWORK);
    return publicJson({ market: rule ? { ...found.market, rule } : found.market, open: found.open }, 5);
  } catch {
    return Response.json(
      { error: "The market could not be read." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
