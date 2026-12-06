import { App } from "@/components/App";

import { nextInCategory } from "@/lib/flow";
import { packsForFirstPaint } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const list = await packsForFirstPaint();
  const pack = list?.find((p) => p.code === code);
  const alternative = list && nextInCategory(list, code);
  const choices = pack ? [pack, ...(alternative ? [alternative] : [])] : [];
  return <App key={code} view="pack" initialPackCode={code} initialPacks={list ? choices : undefined} />;
}
