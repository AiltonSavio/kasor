import { PublicKey } from "@solana/web3.js";
import { NETWORK } from "@/lib/config";
import { showsNeverShown } from "@/lib/playerWords";
import { creatorMarket, nowSeconds } from "@/lib/pm/client";
import { eligibleMarket } from "@/lib/pm/market";
import { ruleFor } from "@/lib/pm/rules";
import { builder, marketClient } from "@/lib/pm/settings";

/**
 * One market's own screen (ticket 99): a market the list offers (open) or one that has ended (closed), with its rule. Any
 * other market of the creator is not found here, as it is not in the list.
 */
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
    if (!market || showsNeverShown(market.title)) return notFound();
    const now = nowSeconds();
    const open = eligibleMarket(market, builder, now);
    // a market still trading that the list does not offer (a short QA market) is no market of the app's
    if (!open && market.end > now && !market.winner) return notFound();
    const rule = ruleFor(market.title, NETWORK);
    return Response.json(
      { market: rule ? { ...market, rule } : market, open },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "The market could not be read." }, { status: 503 });
  }
}
