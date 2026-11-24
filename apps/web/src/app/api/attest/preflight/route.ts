import { type PreflightInput, preflight } from "@/server/attestor";
import { createLimiter, limitMessage } from "@/server/limiter";

export const dynamic = "force-dynamic";

/** The same numbers as the attest route: per network address and per Player. */
const perIp = createLimiter({ windowMs: 60_000, max: 20 });
const perPlayer = createLimiter({ windowMs: 10 * 60_000, max: 10 });

const refused = (retryAfterSecs: number) =>
  Response.json(
    { ok: false, kind: "unavailable", reason: "rate-limited", message: limitMessage(retryAfterSecs) },
    { status: 429, headers: { "retry-after": String(retryAfterSecs) } },
  );

/**
 * A dry run before the Deposit: would this Player be refused a Draw of this size? It runs the checks that need no Loan and
 * no Quote, signs nothing and stores nothing. A courtesy, never a gate: the attest route keeps every check.
 */
export async function POST(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip") || "unknown";
  const byIp = perIp.hit(ip);
  if (!byIp.ok) return refused(byIp.retryAfterSecs);

  const input = (await request.json().catch(() => undefined)) as Partial<PreflightInput> | undefined;
  if (!input?.player || !input.principal) {
    return Response.json(
      { ok: false, kind: "refused", reason: "bad-request", message: "player and principal are required" },
      { status: 400 },
    );
  }
  const byPlayer = perPlayer.hit(String(input.player));
  if (!byPlayer.ok) return refused(byPlayer.retryAfterSecs);
  const result = await preflight(input as PreflightInput);
  return Response.json(result, { status: result.ok ? 200 : result.kind === "unavailable" ? 503 : 422 });
}
