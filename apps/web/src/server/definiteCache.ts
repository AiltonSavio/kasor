const PRUNE_AT = 1_000;

/** `ttlMs` may depend on the value: a miss can be kept shorter than a find. */
export function definiteCache<V>(ttlMs: number | ((value: V) => number), clock: () => number = Date.now) {
  const kept = new Map<string, { at: number; value: V }>();
  const lifetime = (value: V) => (typeof ttlMs === "number" ? ttlMs : ttlMs(value));
  return {
    async get(key: string, read: () => Promise<V>): Promise<V> {
      const hit = kept.get(key);
      if (hit && clock() - hit.at < lifetime(hit.value)) return hit.value;
      const value = await read();
      const at = clock();
      if (kept.size >= PRUNE_AT)
        for (const [k, v] of kept) if (at - v.at >= lifetime(v.value)) kept.delete(k);
      kept.set(key, { at, value });
      return value;
    },
    clear(): void {
      kept.clear();
    },
    size(): number {
      return kept.size;
    },
  };
}
