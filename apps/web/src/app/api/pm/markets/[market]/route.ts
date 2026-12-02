import { PublicKey } from "@solana/web3.js";
import { NETWORK } from "@/lib/config";
import { creatorMarket, nowSeconds } from "@/lib/pm/client";
import { eligibleMarket } from "@/lib/pm/market";
import { ruleFor } from "@/lib/pm/rules";
import { builder, marketClient } from "@/lib/pm/settings";

/** One market's own screen (ticket 99): the market with its rule, open or closed, and whether a bet can be placed on it. */
export async function GET(_request: Request, { params }: { params: Promise<{ market: string }> }) {
  const { market: address } = await params;
  const notFound = () => Response.json({ error: "No such market." }, { status: 404 });
  let key: PublicKey;
  try {
    key = new PublicKey(address);
  } catch {
    return notFound();
  }
  if (!builder) return notFound();
  try {
    const market = await creatorMarket(await marketClient(), key, builder);
    if (!market) return notFound();
    const rule = ruleFor(market.title, NETWORK);
    return Response.json(
      { market: rule ? { ...market, rule } : market, open: eligibleMarket(market, builder, nowSeconds()) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "The market could not be read." }, { status: 503 });
  }
}
