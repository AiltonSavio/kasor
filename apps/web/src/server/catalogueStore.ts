import type { Pack } from "../lib/packs";

export type Catalogue = { at: number; packs: Pack[] };
type Store = { read(): Promise<Catalogue | undefined>; write(list: Catalogue): Promise<void> };
type Later = (job: () => Promise<unknown>) => void;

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
    if (Date.now() >= retryAt && (!saved || Date.now() - saved.at >= 55_000)) {
      later(() => refresh().catch((error) => console.warn("Pack catalogue refresh failed", String(error))));
    }
    return saved;
  };
}
