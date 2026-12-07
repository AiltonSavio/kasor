import { NETWORK } from "@/lib/config";
import { creatorMarkets, nowSeconds, readMarket } from "@/lib/pm/client";
import { marketRule } from "@/lib/pm/events";
import { eligibleMarket, qaMarketsOn } from "@/lib/pm/market";
import { builder, marketClient } from "@/lib/pm/settings";
import { publicJson } from "@/server/publicCache";

export async function GET() {
  const creator = builder;
  if (NETWORK === "mainnet" || !creator) return publicJson({ markets: [] }, 0);
  try {
    const client = await marketClient();
    const rows = await creatorMarkets(client, creator);
    const all = rows.map(({ publicKey, account }) => readMarket(publicKey, account));
    const now = nowSeconds();
    const closed = all.filter((m) => m.end <= now || m.winner !== 0).map((m) => m.market);
    const markets = all
      .filter((m) => eligibleMarket(m, creator, now, { qa: qaMarketsOn(NETWORK) }))
      .flatMap((m) => {
        const rule = marketRule(m, NETWORK);
        return rule ? [{ ...m, rule }] : [];
      })
      .sort((a, b) => a.end - b.end);
    return publicJson({ markets, closed }, 5);
  } catch {
    return Response.json(
      { error: "Markets could not be read." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
