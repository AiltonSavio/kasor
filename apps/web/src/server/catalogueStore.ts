import type { Pack } from "../lib/packs";

export type Catalogue = { at: number; packs: Pack[] };
type Store = { read(): Promise<Catalogue | undefined>; write(list: Catalogue): Promise<void> };
type Later = (job: () => Promise<unknown>) => void;

/** A stored list this old is rebuilt after the answer that finds it. */
const REBUILD_AFTER_MS = 55_000;
/** How long the edge keeps a list that is already being rebuilt, so visitors are not sent past it meanwhile. */
const REBUILDING_SHARE_S = 5;

/** Seconds the edge may share this list for. */
export const sharedSeconds = (list: Catalogue, now: number) =>
  Math.max(REBUILDING_SHARE_S, Math.floor((list.at + REBUILD_AFTER_MS - now) / 1000));

export function createCatalogue() {
  let retryAt = 0;
  let retryMs = 5000;
  let building: Promise<Catalogue> | undefined;
  return async (store: Store, build: () => Promise<Pack[]>, later: Later): Promise<Catalogue | undefined> => {
    const saved = await store.read();
    const refresh = () => {
      building ??= (async () => {
        const packs = await build();
        const list = { packs, at: Date.now() };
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
    if (Date.now() >= retryAt && (!saved || Date.now() - saved.at >= REBUILD_AFTER_MS)) {
      later(() => refresh().catch((error) => console.warn("Pack catalogue refresh failed", String(error))));
    }
    return saved;
  };
}
