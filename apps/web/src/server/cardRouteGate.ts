import { createLimiter, limitMessage } from "./limiter";

export const CARD_ROUTE_MAX_PER_MINUTE = 300;

export function createCardRouteGate(options: { max?: number; now?: () => number } = {}) {
  const perIp = createLimiter({
    windowMs: 60_000,
    max: options.max ?? CARD_ROUTE_MAX_PER_MINUTE,
    now: options.now,
  });
  return (request: Request): Response | undefined => {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const limit = perIp.hit(forwarded || request.headers.get("x-real-ip") || "unknown");
    if (limit.ok) return undefined;
    return Response.json(
      { error: limitMessage(limit.retryAfterSecs) },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSecs) } },
    );
  };
}

export const cardRouteGate = createCardRouteGate();
