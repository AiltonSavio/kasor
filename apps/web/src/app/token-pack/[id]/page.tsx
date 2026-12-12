import type { Metadata } from "next";
import { Suspense } from "react";
import { CommunityPage } from "@/components/tokens/CommunityPage";
import { publishedPage } from "@/server/tokenPack/published";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await publishedPage((await params).id);
  if (!page) return { title: "Community page unavailable · Kasor" };
  const title = `${page.draft.title} · Kasor`;
  return {
    title,
    description: "Unofficial community Token Pack on Kasor",
    openGraph: { title, description: "Open a Pack. Keep the Card or sell it for USDC." },
  };
}
export default async function Page({ params }: Props) {
  const page = await publishedPage((await params).id);
  if (!page)
    return (
      <main className="page">
        <h1>Page unavailable</h1>
        <p>This community page is unpublished or disabled. Your paid Packs are still in Your Cards.</p>
        <a href="/cards">Your Cards</a>
      </main>
    );
  return (
    <Suspense>
      <CommunityPage page={page} />
    </Suspense>
  );
}
