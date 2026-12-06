import { cookies } from "next/headers";
import { App } from "@/components/App";
import { LAST_PACK_COOKIE } from "@/lib/lastPack";
import { freshFor } from "@/server/catalogueStore";
import { packsForFirstPaint } from "@/server/packCatalogue";

export default async function Page() {
  const [jar, list] = await Promise.all([cookies(), packsForFirstPaint()]);
  return (
    <App
      initialPacks={list?.packs}
      catalogueAt={list?.at ?? 0}
      catalogueFreshFor={freshFor(list)}
      lastPack={jar.get(LAST_PACK_COOKIE)?.value}
    />
  );
}
