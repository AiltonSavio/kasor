import { revalidateTag, unstable_cache } from "next/cache";
import { after } from "next/server";
import type { Pack } from "../lib/packs";
import { completePacks, markEmpty } from "./packs";

const PACK_LIST_TAG = "pack-list";

const FIRST_PAINT_WAIT_MS = 100;

const sharedPackList = unstable_cache(() => completePacks(), [PACK_LIST_TAG], {
  revalidate: 60,
  tags: [PACK_LIST_TAG],
});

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

export function forgetEmptyPack(code: string): void {
  markEmpty(code);
  revalidateTag(PACK_LIST_TAG, { expire: 0 });
}
