import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { attestBody } from "@/server/attestBody";
import { type PreflightInput, preflight } from "@/server/attestor";
import { limitMessage, sharedLimiter } from "@/server/limiter";
import { visitorAddress } from "@/server/visitor";

export const dynamic = "force-dynamic";

const perIp = sharedLimiter("preflight-ip", { windowMs: 60_000, max: 20 });
// A Borrow asks once, and once more when it first waits for a fresh Quote. A Loan takes a minute at its fastest, so
// ten minutes of them ask 20 times; 30 leaves room for the ones a Player backs out of.
const perPlayer = sharedLimiter("preflight-player", { windowMs: 10 * 60_000, max: 30 });

const refused = (retryAfterSecs: number) =>
  Response.json(
    { ok: false, kind: "unavailable", reason: "rate-limited", message: limitMessage(retryAfterSecs) },
    { status: 429, headers: { "retry-after": String(retryAfterSecs) } },
  );

export async function POST(request: Request) {
  if (networkHides(NETWORK, "borrow")) return new Response(null, { status: 404 });
  const byIp = await perIp.hit(visitorAddress(request));
  if (!byIp.ok) return refused(byIp.retryAfterSecs);

  const input = await attestBody<Partial<PreflightInput>>(request);
  if (input instanceof Response) return input;
  if (!input?.player || !input.principal) {
    return Response.json(
      { ok: false, kind: "refused", reason: "bad-request", message: "player and principal are required" },
      { status: 400 },
    );
  }
  const byPlayer = await perPlayer.hit(String(input.player));
  if (!byPlayer.ok) return refused(byPlayer.retryAfterSecs);
  const result = await preflight(input as PreflightInput);
  return Response.json(result, { status: result.ok ? 200 : result.kind === "unavailable" ? 503 : 422 });
}
