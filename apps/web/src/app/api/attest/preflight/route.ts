import { type PreflightInput, preflight } from "@/server/attestor";
import { limitMessage, sharedLimiter } from "@/server/limiter";
import { visitorAddress } from "@/server/visitor";

export const dynamic = "force-dynamic";

const perIp = sharedLimiter("preflight-ip", { windowMs: 60_000, max: 20 });
const perPlayer = sharedLimiter("preflight-player", { windowMs: 10 * 60_000, max: 10 });

const refused = (retryAfterSecs: number) =>
  Response.json(
    { ok: false, kind: "unavailable", reason: "rate-limited", message: limitMessage(retryAfterSecs) },
    { status: 429, headers: { "retry-after": String(retryAfterSecs) } },
  );

export async function POST(request: Request) {
  const byIp = await perIp.hit(visitorAddress(request));
  if (!byIp.ok) return refused(byIp.retryAfterSecs);

  const input = (await request.json().catch(() => undefined)) as Partial<PreflightInput> | undefined;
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
