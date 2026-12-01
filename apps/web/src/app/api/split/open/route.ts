import { isAddress } from "@solana/kit";
import { createLimiter, limitMessage } from "@/server/limiter";
import { type OpenSplitInput, openSplit } from "@/server/packSplit/open";
import { openSplitDeps } from "@/server/packSplit/runtime";

export const dynamic = "force-dynamic";

/** A split is opened once; a retry or two is normal. Per network address and per Player. */
const perIp = createLimiter({ windowMs: 60_000, max: 20 });
const perPlayer = createLimiter({ windowMs: 10 * 60_000, max: 10 });

const answer = (status: number, body: unknown, headers?: Record<string, string>) =>
  Response.json(body, { status, headers });
const limited = (retryAfterSecs: number) =>
  answer(
    429,
    { ok: false, reason: "rate-limited", message: limitMessage(retryAfterSecs) },
    { "retry-after": String(retryAfterSecs) },
  );

/** Prices the question and returns `open_split` signed by the server, for the Player to sign and send. */
export async function POST(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const byIp = perIp.hit(forwarded || request.headers.get("x-real-ip") || "unknown");
  if (!byIp.ok) return limited(byIp.retryAfterSecs);

  const input = (await request.json().catch(() => undefined)) as Partial<OpenSplitInput> | undefined;
  if (
    typeof input?.player !== "string" ||
    !isAddress(input.player) ||
    typeof input.machine !== "string" ||
    typeof input.question !== "string" ||
    typeof input.answer !== "number"
  ) {
    return answer(400, {
      ok: false,
      reason: "bad-request",
      message: "player, machine, question and answer are required",
    });
  }
  const byPlayer = perPlayer.hit(input.player);
  if (!byPlayer.ok) return limited(byPlayer.retryAfterSecs);

  const deps = openSplitDeps();
  if (!deps)
    return answer(503, { ok: false, reason: "not-configured", message: "Pack Splits are not available." });
  const reply = await openSplit(input as OpenSplitInput, await deps);
  return answer(reply.ok ? 200 : 422, reply);
}
