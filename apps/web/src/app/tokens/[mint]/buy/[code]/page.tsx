import type { Metadata } from "next";
import { Suspense } from "react";
import { TokenCheckout } from "@/components/tokens/TokenCheckout";
import { tokenPageTitle } from "@/lib/brand";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { canonicalPage } from "@/server/tokenPack/published";

export const metadata: Metadata = {
  title: tokenPageTitle(),
  description: "Rip one Pack, keep the Card or sell it and receive the token in your own wallet.",
};

export default async function Page({
  params,
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  params: Promise<{ mint: string; code: string }>;
}) {
  const { mint, code } = await params;
  const query = await searchParams;
  // A bound Purchase always resumes on its recorded terms, including after reset.
  const page = query.session === undefined ? await canonicalPage(mint) : undefined;
  if (
    query.session === undefined &&
    ((page && !page.draft.packs.includes(code)) ||
      (query.design !== undefined && query.design !== `${page?.id}.${page?.revision}`))
  )
    return (
      <main className="page">
        This page changed. <a href={mintPath(mint)}>Review the current Packs</a>
      </main>
    );
  return (
    <Suspense>
      <TokenCheckout
        community={page ? { page, source: query.source === "button" ? "button" : "page" } : undefined}
        key={`${mint}/${code}/${page?.id}/${page?.revision}`}
        mint={mint}
        code={code}
      />
    </Suspense>
  );
}
