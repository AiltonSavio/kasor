import { App } from "@/components/App";
import { packsForFirstPaint } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";

/** The whole stored list comes with the page: it fills the client's pack list, so the next screen starts from it. */
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stored = await packsForFirstPaint();
  return (
    <App
      key={code}
      view="pack"
      initialPackCode={code}
      catalogueAge={stored && Date.now() - stored.at}
      initialPacks={stored?.packs}
    />
  );
}
