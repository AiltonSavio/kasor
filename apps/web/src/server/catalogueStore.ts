import type { Pack } from "../lib/packs";

export type Catalogue = { at: number; packs: Pack[] };
type Store = { read(): Promise<Catalogue | undefined>; write(list: Catalogue): Promise<void> };
type Later = (job: () => Promise<unknown>) => void;

export function createCatalogue() {
  let building: Promise<Catalogue> | undefined;
  return async (store: Store, build: () => Promise<Pack[]>, later: Later): Promise<Catalogue> => {
    const saved = await store.read();
    const refresh = () => {
      building ??= (async () => {
        const packs = await build();
        const list = { packs, at: Date.now() };
        await store.write(list);
        return list;
      })().finally(() => {
        building = undefined;
      });
      return building;
    };
    if (!saved) return refresh();
    if (Date.now() - saved.at >= 60_000) {
      later(() => refresh().catch((error) => console.warn("Pack catalogue refresh failed", String(error))));
    }
    return saved;
  };
}
