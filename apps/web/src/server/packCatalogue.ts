// The pack list for the main page's first HTML (ticket 59), so the first pack is drawn by the server, not swapped in after load.
// It is kept in Next's data cache rather than module memory: on disk, so a restarted server starts warm, and shared by every
// server process (or edge isolate in front) that uses the same cache handler.
import { revalidateTag, unstable_cache } from "next/cache";
import { after } from "next/server";
import type { Pack } from "../lib/packs";
import { completePacks, markEmpty } from "./packs";

const PACK_LIST_TAG = "pack-list";

/** How long the page waits for the cache: a warm one answers in a few milliseconds, a cold one reads Collector Crypt for seconds. */
const FIRST_PAINT_WAIT_MS = 100;

const sharedPackList = unstable_cache(() => completePacks(), [PACK_LIST_TAG], {
  revalidate: 60,
  tags: [PACK_LIST_TAG],
});

/**
 * The cached pack list, or nothing when the cache is cold or the list cannot be read whole: the page then shows the skeleton and
 * the app asks `/api/packs`, as before. A cold read is not abandoned: it is handed to `keepAlive` (Next's `after`, which holds the
 * request open on hosts that end work with the response) and fills the cache for the next visit.
 */
export async function packsForFirstPaint(
  read: () => Promise<Pack[]> = sharedPackList,
  waitMs = FIRST_PAINT_WAIT_MS,
  keepAlive: (work: () => Promise<unknown>) => void = after,
): Promise<Pack[] | undefined> {
  const reading = read().catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), waitMs);
  });
  try {
    const first = await Promise.race([reading, late]);
    if (first !== "late") return first;
    keepAlive(() => reading);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** A rip found the machine empty: off this server's list and out of the cached one at once, so no next page offers it. */
export function forgetEmptyPack(code: string): void {
  markEmpty(code);
  revalidateTag(PACK_LIST_TAG, { expire: 0 });
}
