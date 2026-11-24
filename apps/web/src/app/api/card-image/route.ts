import { fetchCardImage } from "@/server/cardImage";
import { createLimiter, limitMessage } from "@/server/limiter";

// A Card's image on our own origin, so WebGL may use it as a texture (the image host sends no CORS headers).
export const dynamic = "force-dynamic";

const perIp = createLimiter({ windowMs: 60_000, max: 60 });

export async function GET(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip") || "unknown";
  const limit = perIp.hit(ip);
  if (!limit.ok) {
    return Response.json(
      { error: limitMessage(limit.retryAfterSecs) },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSecs) } },
    );
  }
  const result = await fetchCardImage(new URL(request.url).searchParams.get("url") ?? "");
  if (!result.ok) return Response.json({ error: result.reason }, { status: result.status });
  return new Response(result.bytes as BodyInit, {
    headers: {
      "content-type": result.type,
      "cache-control": "public, max-age=86400, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
