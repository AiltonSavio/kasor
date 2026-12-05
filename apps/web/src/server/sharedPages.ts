/** A page as it was read, and when. */
export type KeptPage<P> = { at: number; page: P };
/** Pages kept where every instance of the server finds them. */
export type PageStore<P> = {
  get: (key: string) => Promise<KeptPage<P> | undefined>;
  put: (key: string, entry: KeptPage<P>) => Promise<void>;
};

type PageCache = Pick<Cache, "match" | "put">;

/** How long a kept page stays in the shared cache: as long as an old copy may still be served. */
export const KEEP_SECONDS = 6 * 3600;
const keyUrl = (key: string) => `https://pages.kasor.internal/cc/${encodeURIComponent(key)}`;

/** Cloudflare's cache of this location, shared by every instance there. */
export function cachePages<P>(cache: PageCache): PageStore<P> {
  return {
    async get(key) {
      const hit = await cache.match(keyUrl(key));
      return hit ? await hit.json() : undefined;
    },
    async put(key, entry) {
      await cache.put(
        keyUrl(key),
        Response.json(entry, { headers: { "cache-control": `max-age=${KEEP_SECONDS}` } }),
      );
    },
  };
}

/** The shared store when the host has one (Cloudflare), else none: one Node server keeps its pages in memory. */
export function sharedPages<P>(): PageStore<P> | undefined {
  const cache = (globalThis as { caches?: { default?: PageCache } }).caches?.default;
  return cache ? cachePages<P>(cache) : undefined;
}
