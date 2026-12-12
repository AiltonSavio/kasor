import { isAddress } from "@solana/kit";
import { coinGeckoKeys, createCoinGecko } from "@/server/coingecko";
import { createLimiter } from "@/server/limiter";
import { visitorAddress } from "@/server/visitor";

const limiter = createLimiter({ windowMs: 60000, max: 10 });
const coins = createCoinGecko({ keys: coinGeckoKeys(process.env) });

// A name and artwork for a mock-up say nothing about eligibility to trade.
export async function GET(request: Request) {
  const mint = new URL(request.url).searchParams.get("mint") ?? "";
  if (!isAddress(mint)) return Response.json({}, { status: 400 });
  if (!limiter.hit(visitorAddress(request)).ok) return Response.json({}, { status: 429 });
  try {
    const market = (await coins.markets([mint])).get(mint);
    return Response.json({
      symbol: market?.symbol,
      name: market?.name || market?.symbol,
      image: market?.image,
    });
  } catch {
    return Response.json({}, { status: 503 });
  }
}
