import { limitSentence } from "@/lib/waitWords";
import { type SharedObjects, sharedObjects } from "./host";

export type LimitResult = { ok: true } | { ok: false; retryAfterSecs: number };
export type Limit = { windowMs: number; max: number };

/** The one rule: at most `max` hits in any `windowMs`. Returns the hits to keep, or how long the next one must wait. */
function admit(times: number[], at: number, limit: Limit): { ok: true; times: number[] } | LimitResult {
  const recent = times.filter((t) => t > at - limit.windowMs);
  if (recent.length >= limit.max) {
    const oldest = recent[0] ?? at;
    return { ok: false, retryAfterSecs: Math.max(1, Math.ceil((oldest + limit.windowMs - at) / 1000)) };
  }
  return { ok: true, times: [...recent, at] };
}

export function createLimiter(options: Limit & { now?: () => number }) {
  const now = options.now ?? (() => Date.now());
  const hits = new Map<string, number[]>();
  let lastPruneAt = Number.NEGATIVE_INFINITY;
  const pruneEveryMs = Math.min(options.windowMs, 10_000);

  const prune = (at: number) => {
    lastPruneAt = at;
    const cutoff = at - options.windowMs;
    for (const [key, times] of hits) {
      const recent = times.filter((t) => t > cutoff);
      if (recent.length === 0) hits.delete(key);
      else if (recent.length !== times.length) hits.set(key, recent);
    }
  };

  return {
    hit(key: string): LimitResult {
      const at = now();
      const admitted = admit(hits.get(key) ?? [], at, options);
      if (!("times" in admitted)) return admitted;
      hits.set(key, admitted.times);
      if (hits.size > 5000 && (at - lastPruneAt >= pruneEveryMs || hits.size > 10_000)) prune(at);
      return { ok: true };
    },
  };
}

export type LimitStorage = {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  setAlarm(at: number): Promise<void>;
};

/** One key's hits kept in a Durable Object's storage, so every instance of the server counts the same hits. */
export async function hitStored(storage: LimitStorage, at: number, limit: Limit): Promise<LimitResult> {
  const admitted = admit((await storage.get<number[]>("hits")) ?? [], at, limit);
  if (!("times" in admitted)) return admitted;
  await storage.put("hits", admitted.times);
  await storage.setAlarm(at + limit.windowMs);
  return { ok: true };
}

export type SharedLimiter = { hit(key: string): Promise<LimitResult> };

/**
 * A limit that must hold whichever instance serves the request (the Attestor's): counted in the host's shared objects
 * when it has them, in this process otherwise.
 */
export function sharedLimiter(
  name: string,
  limit: Limit,
  objects: () => Pick<SharedObjects, "limit"> | undefined = sharedObjects,
): SharedLimiter {
  const local = createLimiter(limit);
  return {
    hit: async (key) => objects()?.limit(`${name}:${key}`, limit) ?? local.hit(key),
  };
}

export function limitMessage(retryAfterSecs: number): string {
  return limitSentence(retryAfterSecs);
}
