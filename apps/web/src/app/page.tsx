import { cookies } from "next/headers";
import { App } from "@/components/App";
import { LAST_PACK_COOKIE } from "@/lib/lastPack";
import { packsForFirstPaint } from "@/server/packCatalogue";

/**
 * The first screen, drawn by the server with the pack the Player will see: the cached pack list and the last pack from its cookie
 * (ticket 59); the app reads the chip from the address. A cold cache draws the skeleton, and the app reads the list after load.
 */
export default async function Page() {
  const [jar, packs] = await Promise.all([cookies(), packsForFirstPaint()]);
  return <App initialPacks={packs} lastPack={jar.get(LAST_PACK_COOKIE)?.value} />;
}
