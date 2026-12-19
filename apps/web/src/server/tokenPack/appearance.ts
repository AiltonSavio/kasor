import { isAddress } from "@solana/kit";
import type { CoinGecko } from "../coingecko";
import type { LimitResult } from "../limiter";
import { metadataNames, type TokenMetadataReader } from "../tokenMetadata";
import { visitorAddress } from "../visitor";
import { tokenNames } from "./read";

// A name and artwork for a mock-up say nothing about eligibility to trade.
// CoinGecko listing first (priced or unpriced), then on-chain metadata (DAS `getAsset`) with a bounded image route.
export function createAppearanceRoute(deps: {
  coingecko: () => CoinGecko | undefined;
  metadata: TokenMetadataReader;
  limiter: { hit: (key: string) => LimitResult };
}) {
  return async function handle(request: Request): Promise<Response> {
    const mint = new URL(request.url).searchParams.get("mint") ?? "";
    if (!isAddress(mint)) return Response.json({}, { status: 400 });
    if (!deps.limiter.hit(visitorAddress(request)).ok) return Response.json({}, { status: 429 });
    const coins = deps.coingecko();
    if (!coins) return Response.json({}, { status: 503 });
    try {
      const listing = (await coins.listings([mint])).get(mint);
      if (listing && (listing.name || listing.symbol || listing.image)) {
        const named = tokenNames(mint, listing);
        return Response.json({
          symbol: named.symbol,
          name: named.name,
          ...(named.image ? { image: named.image } : {}),
        });
      }
      const meta = await deps.metadata.read(mint);
      if (meta) {
        const named = metadataNames(mint, meta);
        return Response.json({
          symbol: named.symbol,
          name: named.name,
          ...(named.image ? { image: named.image } : {}),
          fromMetadata: true,
        });
      }
      return Response.json({});
    } catch {
      return Response.json({}, { status: 503 });
    }
  };
}
