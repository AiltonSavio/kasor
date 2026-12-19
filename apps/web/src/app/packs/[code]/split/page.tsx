import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SplitPackScreen } from "@/components/SplitPackScreen";
import { NETWORK } from "@/lib/config";
import { pageTitle } from "@/lib/linkPreview";
import { HOME } from "@/lib/routes";
import { supportsTokenSplit } from "@/lib/tokenPack/community";
import { mintPath, mintProblem } from "@/lib/tokenPack/mintPath";
import { canonicalPage } from "@/server/tokenPack/published";

export const metadata: Metadata = { title: pageTitle("Split a Pack") };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!supportsTokenSplit(NETWORK)) redirect(HOME);
  const { code } = await params;
  const query = await searchParams;
  if (typeof query.token !== "string" || mintProblem(query)) redirect(HOME);
  const mint = query.token;
  const page = await canonicalPage(mint);
  if (
    !page?.draft.actions?.split ||
    !page.draft.packs.includes(code) ||
    query.design !== `${page.id}.${page.revision}` ||
    (query.source !== "button" && query.source !== "page")
  )
    redirect(mintPath(mint, code));
  return (
    <SplitPackScreen
      code={code}
      context={{ network: NETWORK, mint, page: page.id, revision: page.revision, source: query.source }}
    />
  );
}
