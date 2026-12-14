import type { Pack } from "../lib/packs";
import { publicJson, REFRESH_AT_HEADER } from "./publicCache";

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

/** How often the edge asks again while a list is being rebuilt, so the rebuilt list replaces its copy soon after it lands. */
const REFRESH_WHILE_REBUILDING_MS = 2000;

/**
 * Seconds the edge may share this list for: what is left of its minute, less the browsers' second of
 * stale-while-revalidate, and at least a second, so a rebuild that runs late does not send every visitor past the edge.
 */
export function edgeLifetimeSeconds(list: Catalogue, now: number) {
  return Math.max(1, Math.floor((list.at + SHOWN_AT_MOST_MS - now) / 1000) - 1);
}

/** When the edge should refresh its copy behind an answer: at the rebuild point, then every two seconds until it lands. */
const edgeRefreshAt = (list: Catalogue, now: number) =>
  dueForRebuild(list, now) ? now + REFRESH_WHILE_REBUILDING_MS : list.at + REBUILD_AFTER_MS;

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

/** The build a visitor was handed: the new list, dated from when its build started, or undefined when it failed. */
async function rebuildNow(keeper: CatalogueKeeper, build: () => Promise<Pack[]>) {
  const at = Date.now();
  try {
    const list = { packs: await build(), at };
    await keeper.built(list);
    return list;
  } catch (error) {
    console.warn("Pack catalogue refresh failed", String(error));
    await keeper.failed();
    return undefined;
  }
}

/** A visitor's read: the stored list at once and, when handed the rebuild, the build after the answer is sent. */
export async function readCatalogue(
  keeper: CatalogueKeeper,
  build: () => Promise<Pack[]>,
  later: Later,
): Promise<Catalogue | undefined> {
  const { list, rebuild } = await keeper.read();
  if (rebuild) later(() => rebuildNow(keeper, build));
  return list;
}

/**
 * A read that judges on the list (a token's Packs), so it needs one no older than `maxAgeMs`. A list that young is
 * answered at once, as `readCatalogue` does. An older one is rebuilt inside the request when this visitor is handed the
 * rebuild; otherwise the visitor waits for the one who was, up to `waitMs`. A failed or late rebuild answers the stored
 * list, which the caller refuses.
 */
export async function readFreshCatalogue(
  keeper: CatalogueKeeper,
  build: () => Promise<Pack[]>,
  later: Later,
  { maxAgeMs, waitMs = 15_000, pollMs = 500 }: { maxAgeMs: number; waitMs?: number; pollMs?: number },
): Promise<Catalogue | undefined> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const { list, rebuild } = await keeper.read();
    if (list && Date.now() - list.at < maxAgeMs) {
      if (rebuild) later(() => rebuildNow(keeper, build));
      return list;
    }
    if (rebuild) {
      // Handed to `later` as well, so a visitor who hangs up does not cancel the build and leave its lease unreleased.
      const job = rebuildNow(keeper, build);
      later(() => job);
      return (await job) ?? list;
    }
    if (Date.now() >= deadline) return list;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/**
 * The pack list's answer to a visitor: the list at once, shared at the edge for its lifetime with the point to refresh it,
 * or a 503 that is never cached. The same answer from the Worker's front door and from the Next route.
 */
export async function answerPackList(read: () => Promise<Catalogue | undefined>): Promise<Response> {
  try {
    const list = await read();
    if (list) {
      const now = Date.now();
      const answer = publicJson({ packs: list.packs }, edgeLifetimeSeconds(list, now));
      answer.headers.set(REFRESH_AT_HEADER, String(edgeRefreshAt(list, now)));
      return answer;
    }
  } catch (error) {
    console.warn("Pack catalogue could not be read", String(error));
  }
  return Response.json(
    { packs: [], error: "Collector Crypt's pack list could not be read." },
    { status: 503, headers: { "cache-control": "no-store", "retry-after": "2" } },
  );
}
