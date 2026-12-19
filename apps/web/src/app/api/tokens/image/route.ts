import { createLimiter } from "@/server/limiter";
import { createTokenImageRoute } from "@/server/tokenMetadata";
import { tokenMetadata } from "@/server/tokenPack/runtime";

// A new token's creator-chosen image served through our own origin, bounded in bytes and time.
export const dynamic = "force-dynamic";

const perIp = createLimiter({ windowMs: 60_000, max: 60 });

export const GET = createTokenImageRoute({ metadata: tokenMetadata, limiter: perIp });
