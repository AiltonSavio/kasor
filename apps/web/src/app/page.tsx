import { cookies } from "next/headers";
import { App } from "@/components/App";
import { LAST_PACK_COOKIE } from "@/lib/lastPack";
import { packsForFirstPaint } from "@/server/packCatalogue";

export default async function Page() {
  const [jar, packs] = await Promise.all([cookies(), packsForFirstPaint()]);
  return <App initialPacks={packs} lastPack={jar.get(LAST_PACK_COOKIE)?.value} />;
}
