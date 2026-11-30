import { NETWORK } from "@/lib/config";
import { creatorMarkets, nowSeconds, readMarket } from "@/lib/pm/client";
import { eligibleMarket } from "@/lib/pm/market";
import { ruleFor } from "@/lib/pm/rules";
import { builder, marketClient } from "@/lib/pm/settings";

export async function GET() {
  const creator = builder;
  if (!creator) return Response.json({ markets: [] });
  try {
    const client = await marketClient();
    const rows = await creatorMarkets(client, creator);
    const all = rows.map(({ publicKey, account }) => readMarket(publicKey, account));
    const now = nowSeconds();
    const closed = all.filter((m) => m.end <= now || m.winner !== 0).map((m) => m.market);
    const markets = all
      .filter((m) => eligibleMarket(m, creator, now))
      .map((m) => ({ ...m, rule: ruleFor(m.title, NETWORK) }))
      .sort((a, b) => a.end - b.end);
    return Response.json({ markets, closed }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Markets could not be read." }, { status: 503 });
  }
}
