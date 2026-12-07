import type { Pack } from "../lib/packs";
import { publicJson } from "./publicCache";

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

/** A rebuild that has not reported back by then is taken as lost, and the next visitor is handed it. */
const REBUILD_LEASE_MS = 30_000;

/** What the store answers a visitor: the list, and whether this visitor is the one to rebuild it. */
export type CatalogueRead = { list: Catalogue | undefined; rebuild: boolean };

/** The side of the store that answers visitors. On Cloudflare it lives in one Durable Object; on a lone server, in memory. */
export type CatalogueKeeper = {
  read(): Promise<CatalogueRead>;
  built(list: Catalogue): Promise<void>;
  failed(): Promise<void>;
};

/**
 * Keeps the last good list and hands its rebuild to one visitor at a time. It never builds itself, so a visitor never
 * waits behind a build. A failed build leaves the list as it was and backs off before the next one is handed out.
 */
export function catalogueKeeper(storage: Store): CatalogueKeeper {
  let leaseUntil = 0;
  let retryAt = 0;
  let retryMs = 5000;
  return {
    async read() {
      const list = await storage.read();
      const now = Date.now();
      const rebuild = now >= leaseUntil && now >= retryAt && (!list || dueForRebuild(list, now));
      if (rebuild) leaseUntil = now + REBUILD_LEASE_MS;
      return { list, rebuild };
    },
    async built(list) {
      await storage.write(list);
      leaseUntil = 0;
      retryAt = 0;
      retryMs = 5000;
    },
    async failed() {
      leaseUntil = 0;
      retryAt = Date.now() + retryMs;
      retryMs = Math.min(60_000, retryMs * 2);
    },
  };
}

/** A visitor's read: the stored list at once and, when handed the rebuild, the build after the answer is sent. */
export async function readCatalogue(
  keeper: CatalogueKeeper,
  build: () => Promise<Pack[]>,
  later: Later,
): Promise<Catalogue | undefined> {
  const { list, rebuild } = await keeper.read();
  if (rebuild) {
    later(async () => {
      const at = Date.now();
      try {
        await keeper.built({ packs: await build(), at });
      } catch (error) {
        console.warn("Pack catalogue refresh failed", String(error));
        await keeper.failed();
      }
    });
  }
  return list;
}

/** The oldest list a server answers from memory: the edge can still share it for a second within its minute. */
const ANSWERED_FROM_MEMORY_MS = SHOWN_AT_MOST_MS - 2000;

/**
 * One server's copy of the last list it read or built. The store is slow on the first call after it has sat idle, and the
 * edge keeps it idle between misses, so a server that holds a list young enough answers from it and reads the store after
 * the answer. A server with nothing kept, or only a list near the end of its minute, waits for the store.
 */
export function catalogueMemory() {
  let kept: Catalogue | undefined;
  const keep = (list: Catalogue | undefined) => {
    if (list && (!kept || list.at > kept.at)) kept = list;
    return kept;
  };
  return {
    async read(keeper: CatalogueKeeper, build: () => Promise<Pack[]>, later: Later) {
      const remembering: CatalogueKeeper = {
        ...keeper,
        built: async (list) => {
          await keeper.built(list);
          keep(list);
        },
      };
      if (!kept || Date.now() - kept.at > ANSWERED_FROM_MEMORY_MS)
        return keep(await readCatalogue(remembering, build, later));
      later(async () => {
        try {
          keep(await readCatalogue(remembering, build, later));
        } catch (error) {
          console.warn("Pack catalogue could not be read after an answer", String(error));
        }
      });
      return kept;
    },
  };
}

/**
 * The pack list's answer to a visitor: the list at once, shared at the edge for its lifetime, or a 503 that is never
 * cached. The same answer from the Worker's front door and from the Next route.
 */
export async function answerPackList(read: () => Promise<Catalogue | undefined>): Promise<Response> {
  try {
    const list = await read();
    if (list) return publicJson({ packs: list.packs }, edgeLifetimeSeconds(list, Date.now()));
  } catch (error) {
    console.warn("Pack catalogue could not be read", String(error));
  }
  return Response.json(
    { packs: [], error: "Collector Crypt's pack list could not be read." },
    { status: 503, headers: { "cache-control": "no-store", "retry-after": "2" } },
  );
}
