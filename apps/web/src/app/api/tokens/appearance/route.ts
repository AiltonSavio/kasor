import { createLimiter } from "@/server/limiter";
import { createAppearanceRoute } from "@/server/tokenPack/appearance";
import { tokenCoinGecko, tokenMetadata } from "@/server/tokenPack/runtime";

const limiter = createLimiter({ windowMs: 60000, max: 10 });

// A name and artwork for a mock-up say nothing about eligibility to trade.
export const GET = createAppearanceRoute({
  coingecko: tokenCoinGecko,
  metadata: tokenMetadata,
  limiter,
});
