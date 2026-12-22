import { usdcBalance } from "@/lib/chain";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { currentTokenPage } from "@/server/checkout/runtime";
import { createLimiter, limitMessage } from "@/server/limiter";
import { openSplitDeps } from "@/server/packSplit/runtime";
import { tokenSplit } from "@/server/tokenPack/actions";
import { isTokenMint } from "@/server/tokenPack/isToken";
import { packsOnSale } from "@/server/tokenPack/runtime";
import { visitorAddress } from "@/server/visitor";

const perIp = createLimiter({ windowMs: 60000, max: 20 });
const previews = createLimiter({ windowMs: 60000, max: 60 });
const perPlayer = createLimiter({ windowMs: 600000, max: 10 });
const reply = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const limited = (seconds: number) =>
  reply(429, { ok: false, reason: "rate-limited", message: limitMessage(seconds) });
export async function POST(request: Request) {
  if (networkHides(NETWORK, "split")) return new Response(null, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return reply(400, { ok: false, reason: "bad-request" });
  const ip = (body.preview === true ? previews : perIp).hit(visitorAddress(request));
  if (!ip.ok) return limited(ip.retryAfterSecs);
  if (body.preview !== true && typeof body.player === "string") {
    const player = perPlayer.hit(body.player);
    if (!player.ok) return limited(player.retryAfterSecs);
  }
  try {
    const result = await tokenSplit(body, {
      network: NETWORK,
      current: currentTokenPage,
      isToken: isTokenMint,
      lane: openSplitDeps,
      onSale: packsOnSale,
      balance: usdcBalance,
    });
    return reply(result.ok ? 200 : 403, result);
  } catch {
    return reply(503, {
      ok: false,
      reason: "unavailable",
      message: "Pack Split is unavailable. Try again later.",
    });
  }
}
