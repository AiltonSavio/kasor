import { App } from "@/components/App";
import { packsForFirstPaint } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stored = await packsForFirstPaint();
  return (
    <App
      key={code}
      view="pack-or-pump"
      initialPackCode={code}
      catalogueAge={stored && Date.now() - stored.at}
      initialPacks={stored?.packs}
    />
  );
}
