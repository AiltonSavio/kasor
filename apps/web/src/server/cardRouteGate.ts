import { createLimiter, limitMessage } from "./limiter";
import { visitorAddress } from "./visitor";

export const CARD_ROUTE_MAX_PER_MINUTE = 300;

export function createCardRouteGate(options: { max?: number; now?: () => number } = {}) {
  const perIp = createLimiter({
    windowMs: 60_000,
    max: options.max ?? CARD_ROUTE_MAX_PER_MINUTE,
    now: options.now,
  });
  return (request: Request): Response | undefined => {
    const limit = perIp.hit(visitorAddress(request));
    if (limit.ok) return undefined;
    return Response.json(
      { error: limitMessage(limit.retryAfterSecs) },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSecs), "cache-control": "no-store" } },
    );
  };
}

export const cardRouteGate = createCardRouteGate();
