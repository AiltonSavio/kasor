import { cookies } from "next/headers";
import { App } from "@/components/App";
import { LAST_PACK_COOKIE } from "@/lib/lastPack";
import { packsForFirstPaint } from "@/server/packCatalogue";

export default async function Page() {
  const [jar, list] = await Promise.all([cookies(), packsForFirstPaint()]);
  return (
    <App
      initialPacks={list?.packs}
      catalogueAt={list?.at ?? 0}
      catalogueFreshFor={list ? Math.max(0, list.at + 55_000 - Date.now()) : 0}
      lastPack={jar.get(LAST_PACK_COOKIE)?.value}
    />
  );
}
