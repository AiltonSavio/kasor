/**
 * Set by our Worker on every request it serves or passes to the server behind it, from Cloudflare's `cf-connecting-ip`;
 * the Worker drops any value a visitor sent (`worker/entry.ts`).
 */
export const VISITOR_HEADER = "x-kasor-visitor";

/** `KASOR_HOST` says what stands in front of this server: `cloudflare` in the Worker, `origin` on the server behind it. */
export const behindOurWorker = (env: Record<string, string | undefined> = process.env) =>
  env.KASOR_HOST === "cloudflare" || env.KASOR_HOST === "origin";

/**
 * The address the limits count a visitor by. Behind our Worker it is the one Cloudflare named and nothing else: a
 * visitor writes `x-forwarded-for` themselves. On a laptop it is what the local proxy says.
 */
export function visitorAddress(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): string {
  const headers = request.headers;
  if (behindOurWorker(env)) return headers.get(VISITOR_HEADER) || "unknown";
  return headers.get("x-real-ip") || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
