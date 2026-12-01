import { type AttestInput, attestDraw } from "@/server/attestor";
import { createLimiter, limitMessage } from "@/server/limiter";
import { bindDraw } from "@/server/referrals/bind";
import { referralStore } from "@/server/referrals/runtime";

export const dynamic = "force-dynamic";

/** Sandbox numbers: a Borrow asks once, a retry or two is normal. Per network address and per Player. */
const perIp = createLimiter({ windowMs: 60_000, max: 20 });
const perPlayer = createLimiter({ windowMs: 10 * 60_000, max: 10 });

const refused = (retryAfterSecs: number) =>
  Response.json(
    { ok: false, kind: "unavailable", reason: "rate-limited", message: limitMessage(retryAfterSecs) },
    { status: 429, headers: { "retry-after": String(retryAfterSecs) } },
  );

export async function POST(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip") || "unknown";
  const byIp = perIp.hit(ip);
  if (!byIp.ok) return refused(byIp.retryAfterSecs);

  const input = (await request.json().catch(() => undefined)) as Partial<AttestInput> | undefined;
  if (!input?.card || !input.player || !input.principal || !input.quote) {
    return Response.json(
      {
        ok: false,
        kind: "refused",
        reason: "bad-request",
        message: "card, player, principal and quote are required",
      },
      { status: 400 },
    );
  }
  const byPlayer = perPlayer.hit(String(input.player));
  if (!byPlayer.ok) return refused(byPlayer.retryAfterSecs);
  const result = await attestDraw(input as AttestInput);
  if (result.ok) {
    try {
      // ticket 43: the browser's referral code, bound to this exact Draw message
      bindDraw(referralStore(), { ref: (input as { ref?: unknown }).ref, outcome: result });
    } catch (error) {
      // a referral that cannot be written never stops a borrow
      console.error(JSON.stringify({ level: "error", msg: "referral-bind", error: String(error) }));
    }
  }
  return Response.json(result, { status: result.ok ? 200 : result.kind === "unavailable" ? 503 : 422 });
}
