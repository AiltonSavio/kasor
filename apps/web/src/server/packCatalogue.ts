// The pack list for the main page's first HTML (ticket 59). It is kept in Next's data cache, which outlives one server instance
// (each Cloudflare isolate has its own module memory), so the first pack is drawn by the server, not swapped in after load.
import { unstable_cache } from "next/cache";
import type { Pack } from "../lib/packs";
import { completePacks } from "./packs";

/** The data cache's tag for the pack list: a pack a rip found empty clears it (`POST /api/packs`). */
export const PACK_LIST_TAG = "pack-list";

/** How long the page waits for the cache: a warm one answers in a few milliseconds, a cold one reads Collector Crypt for seconds. */
const FIRST_PAINT_WAIT_MS = 100;

const sharedPackList = unstable_cache(() => completePacks(), ["pack-list"], {
  revalidate: 60,
  tags: [PACK_LIST_TAG],
});

/**
 * The cached pack list, or nothing when the cache is cold or the list cannot be read whole: the page then shows the skeleton and
 * the app asks `/api/packs`, as before. A cold read is not abandoned: it fills the cache for the next visit.
 */
export async function packsForFirstPaint(
  read: () => Promise<Pack[]> = sharedPackList,
  waitMs = FIRST_PAINT_WAIT_MS,
): Promise<Pack[] | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs);
  });
  try {
    return await Promise.race([read().catch(() => undefined), late]);
  } finally {
    clearTimeout(timer);
  }
}
