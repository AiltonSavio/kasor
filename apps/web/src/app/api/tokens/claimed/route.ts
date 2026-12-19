import { createClaimedTokens } from "@/server/tokenPack/claimed";
import { claimedPages } from "@/server/tokenPack/published";
import { tokenCoinGecko, tokenMetadata } from "@/server/tokenPack/runtime";

export const dynamic = "force-dynamic";

const claimedTokens = createClaimedTokens({
  list: claimedPages,
  coingecko: tokenCoinGecko,
  metadata: tokenMetadata,
});

export const GET = (request: Request) => claimedTokens.handle(request);
