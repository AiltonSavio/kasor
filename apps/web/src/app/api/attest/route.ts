import { hasUnexpectedDrawField } from "@kasor/service";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { attestBody, unexpectedField } from "@/server/attestBody";
import { type AttestInput, attestDraw } from "@/server/attestor";
import { limitMessage, sharedLimiter } from "@/server/limiter";
import { bindAttestedDraw } from "@/server/referrals/bindAttested";
import { visitorAddress } from "@/server/visitor";

export const dynamic = "force-dynamic";

const perIp = sharedLimiter("attest-ip", { windowMs: 60_000, max: 20 });
// A Borrow asks once, and once more for each spent Quote; a Loan takes a minute at its fastest. 20 fits ten Loans in
// ten minutes that each met one spent Quote.
const perPlayer = sharedLimiter("attest-player", { windowMs: 10 * 60_000, max: 20 });

const refused = (retryAfterSecs: number) =>
  Response.json(
    { ok: false, kind: "unavailable", reason: "rate-limited", message: limitMessage(retryAfterSecs) },
    { status: 429, headers: { "retry-after": String(retryAfterSecs) } },
  );

export async function POST(request: Request) {
  const byIp = await perIp.hit(visitorAddress(request));
  if (!byIp.ok) return refused(byIp.retryAfterSecs);

  const input = await attestBody<Partial<AttestInput> & { ref?: unknown }>(request);
  if (input instanceof Response) return input;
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
  const { ref, ...asked } = input;
  if (hasUnexpectedDrawField(asked)) return unexpectedField();
  if (input.split !== undefined)
    return Response.json(
      {
        ok: false,
        kind: "refused",
        reason: "split-unavailable",
        message: "Borrowing for a Split seat is unavailable.",
      },
      { status: 422 },
    );
  if (networkHides(NETWORK, "borrow")) return new Response(null, { status: 404 });
  const byPlayer = await perPlayer.hit(String(input.player));
  if (!byPlayer.ok) return refused(byPlayer.retryAfterSecs);
  const result = await attestDraw(asked as AttestInput);
  if (result.ok) {
    try {
      const held = await bindAttestedDraw({ ref, outcome: result });
      if (held) return held;
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "referral-bind",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  }
  return Response.json(result, { status: result.ok ? 200 : result.kind === "unavailable" ? 503 : 422 });
}
