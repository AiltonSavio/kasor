import type { Pack } from "../lib/packs";

export type Catalogue = { at: number; packs: Pack[] };
type Store = { read(): Promise<Catalogue | undefined>; write(list: Catalogue): Promise<void> };
type Later = (job: () => Promise<unknown>) => void;

/** How old a pack list may be on screen (the spec's "How stale may a screen be"). */
const SHOWN_AT_MOST_MS = 60_000;
/**
 * A stored list this old is rebuilt after the answer that finds it. A rebuild takes several seconds, so this leaves it the
 * rest of the minute to land while the edge still holds the old list.
 */
const REBUILD_AFTER_MS = 40_000;

/** Due once the edge can no longer hold the list for a whole second before the rebuild point. */
const dueForRebuild = (list: Catalogue, now: number) => list.at + REBUILD_AFTER_MS - now < 1000;

/**
 * Seconds the edge may share this list for. A fresh list until its rebuild point, so the next visitor past the edge starts
 * the rebuild; a list being rebuilt for what is left of its minute, less the browsers' second of stale-while-revalidate,
 * and at least a second, so a rebuild that runs late does not send every visitor past the edge.
 */
export function edgeLifetimeSeconds(list: Catalogue, now: number) {
  if (!dueForRebuild(list, now)) return Math.floor((list.at + REBUILD_AFTER_MS - now) / 1000);
  return Math.max(1, Math.floor((list.at + SHOWN_AT_MOST_MS - now) / 1000) - 1);
}

/** Milliseconds until a stored list is due for a rebuild, for a screen drawn from it. */
export const freshFor = (list: Catalogue | undefined) =>
  list ? Math.max(0, list.at + REBUILD_AFTER_MS - Date.now()) : 0;

export function createCatalogue() {
  let retryAt = 0;
  let retryMs = 5000;
  let building: Promise<Catalogue> | undefined;
  return async (store: Store, build: () => Promise<Pack[]>, later: Later): Promise<Catalogue | undefined> => {
    const saved = await store.read();
    const refresh = () => {
      building ??= (async () => {
        const at = Date.now();
        const list = { packs: await build(), at };
        await store.write(list);
        retryAt = 0;
        retryMs = 5000;
        return list;
      })()
        .catch((error) => {
          retryAt = Date.now() + retryMs;
          retryMs = Math.min(60_000, retryMs * 2);
          throw error;
        })
        .finally(() => {
          building = undefined;
        });
      return building;
    };
    if (Date.now() >= retryAt && (!saved || dueForRebuild(saved, Date.now()))) {
      later(() => refresh().catch((error) => console.warn("Pack catalogue refresh failed", String(error))));
    }
    return saved;
  };
}
