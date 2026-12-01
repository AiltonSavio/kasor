import { cookies } from "next/headers";
import { App } from "@/components/App";
import { LAST_PACK_COOKIE } from "@/lib/lastPack";
import { packsForFirstPaint } from "@/server/packCatalogue";

/**
 * The first screen, drawn by the server with the pack the Player will see: the cached pack list, the chip in the address and the
 * last pack from its cookie (ticket 59). A cold cache draws the skeleton, and the app reads the list after load.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ c }, jar, packs] = await Promise.all([searchParams, cookies(), packsForFirstPaint()]);
  return (
    <App
      initialPacks={packs}
      chipParam={typeof c === "string" ? c : undefined}
      lastPack={jar.get(LAST_PACK_COOKIE)?.value}
    />
  );
}
