/** Past this many entries, each new answer first drops the expired ones. */
const PRUNE_AT = 1_000;

/**
 * A cache that keeps a definite answer and never a failed read. `read` returns the answer, including a definite "no" (a table
 * that is not ours, a rule set at another revision), and throws when it could not find out (the network, a timeout): that
 * failure reaches the caller and is not kept, so the next ask reads again. A failed read kept as a verdict blocked people
 * for the whole time it was kept.
 */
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
