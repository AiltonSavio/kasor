import { App } from "@/components/App";

import { nextInCategory } from "@/lib/flow";
import { freshFor } from "@/server/catalogueStore";
import { packsForFirstPaint } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stored = await packsForFirstPaint();
  const list = stored?.packs;
  const pack = list?.find((p) => p.code === code);
  const alternative = list && nextInCategory(list, code);
  const choices = pack ? [pack, ...(alternative ? [alternative] : [])] : [];
  return (
    <App
      key={code}
      view="pack"
      initialPackCode={code}
      catalogueAt={stored?.at ?? 0}
      catalogueFreshFor={freshFor(stored)}
      initialPacks={list ? choices : undefined}
    />
  );
}
