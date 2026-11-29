import { NETWORK } from "@/lib/config";
import { nowSeconds, readMarket } from "@/lib/pm/client";
import { DEV_LOAN, eligibleMarket, MAIN_USDC } from "@/lib/pm/market";
import { builder, marketClient } from "@/lib/pm/settings";

export async function GET() {
  const creator = builder;
  if (!creator) return Response.json({ markets: [] });
  try {
    const client = await marketClient();
    const rows = await client.program.account.market.all([{ memcmp: { offset: 8, bytes: creator } }]);
    const markets = rows
      .filter(({ account }) => account.group.toBase58() === "11111111111111111111111111111111")
      .map(({ publicKey, account }) => readMarket(publicKey, account))
      .filter(
        (m) =>
          eligibleMarket(m, creator, nowSeconds()) &&
          (NETWORK === "mainnet" ? m.mint === MAIN_USDC : m.mint === DEV_LOAN),
      )
      .sort((a, b) => a.end - b.end);
    return Response.json({ markets }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Markets could not be read." }, { status: 503 });
  }
}
