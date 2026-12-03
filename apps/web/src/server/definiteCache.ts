const PRUNE_AT = 1_000;

export function definiteCache<V>(ttlMs: number, clock: () => number = Date.now) {
  const kept = new Map<string, { at: number; value: V }>();
  return {
    async get(key: string, read: () => Promise<V>): Promise<V> {
      const hit = kept.get(key);
      if (hit && clock() - hit.at < ttlMs) return hit.value;
      const value = await read();
      const at = clock();
      if (kept.size >= PRUNE_AT) for (const [k, v] of kept) if (at - v.at >= ttlMs) kept.delete(k);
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
