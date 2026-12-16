import { isAddress } from "@solana/kit";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { attestBody, unexpectedField } from "@/server/attestBody";
import { cardLending } from "@/server/attestor";
import { sharedLimiter } from "@/server/limiter";
import { visitorAddress } from "@/server/visitor";

const perIp = sharedLimiter("card-lending-ip", { windowMs: 60_000, max: 20 });

export async function POST(request: Request) {
  if (networkHides(NETWORK, "borrow")) return new Response(null, { status: 404 });
  const limit = await perIp.hit(visitorAddress(request));
  if (!limit.ok)
    return Response.json(
      { ok: false, reason: "rate-limited" },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSecs) } },
    );
  const input = await attestBody<Record<string, unknown>>(request);
  if (input instanceof Response) return input;
  const { player, card } = input ?? {};
  if (typeof player !== "string" || typeof card !== "string" || !isAddress(player) || !isAddress(card))
    return Response.json({ ok: false, reason: "invalid-request" }, { status: 400 });
  if (Object.keys(input ?? {}).some((field) => field !== "card" && field !== "player"))
    return unexpectedField();
  const result = await cardLending(card, player);
  return Response.json(result, {
    status: !result.ok && result.reason === "attestor-not-configured" ? 503 : 200,
  });
}
