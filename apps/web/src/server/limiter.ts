// A small sliding-window limiter: at most `max` hits per `windowMs` for each key. In memory, so each server process
// counts for itself; a restart forgets. Used by the Attestor route; the starter drip keeps its own counts because it
// must also remember them across a restart.
export type LimitResult = { ok: true } | { ok: false; retryAfterSecs: number };

export function createLimiter(options: { windowMs: number; max: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const hits = new Map<string, number[]>();

  const prune = (at: number) => {
    for (const [key, times] of hits) {
      const recent = times.filter((t) => t > at - options.windowMs);
      if (recent.length === 0) hits.delete(key);
      else hits.set(key, recent);
    }
  };

  return {
    /** Counts one hit for `key` and says whether it is allowed. A refused hit is not counted. */
    hit(key: string): LimitResult {
      const at = now();
      const recent = (hits.get(key) ?? []).filter((t) => t > at - options.windowMs);
      if (recent.length >= options.max) {
        const oldest = recent[0] ?? at;
        return { ok: false, retryAfterSecs: Math.max(1, Math.ceil((oldest + options.windowMs - at) / 1000)) };
      }
      recent.push(at);
      hits.set(key, recent);
      if (hits.size > 5000) prune(at);
      return { ok: true };
    },
  };
}

/** One plain sentence for a refused hit. */
export function limitMessage(retryAfterSecs: number): string {
  const wait =
    retryAfterSecs >= 90 ? `${Math.ceil(retryAfterSecs / 60)} minutes` : `${retryAfterSecs} seconds`;
  return `Too many requests. Please wait ${wait} and try again.`;
}
