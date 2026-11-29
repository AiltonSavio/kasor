import { createLimiter, limitMessage } from "./limiter";

/**
 * How many requests one address may make to the Card routes (`/api/cards/<card>/data` and `/picture`) in a minute. Your
 * Cards asks once per Card and a Card's screen a few times, so this is well above the image route's 60; it stops a loop
 * over made-up mints from making our server ask Collector Crypt without end.
 */
export const CARD_ROUTE_MAX_PER_MINUTE = 300;

/** Counts a request against its address. Returns the refusal to send (429 with when to try again), or nothing to go on. */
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

/** The one allowance both Card routes share. */
export const cardRouteGate = createCardRouteGate();
