import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";
import { Suspense } from "react";
import { MintPage } from "@/components/tokens/MintPage";
import { TokenFindScreen } from "@/components/tokens/TokenScreens";
import { PRODUCT_LINE } from "@/lib/brand";
import { HOME_PAGE_TITLE } from "@/lib/linkPreview";
import { legacyMintPath } from "@/lib/routes";
import { sharePreview } from "@/lib/sharePreview";

const title = HOME_PAGE_TITLE;
const description = `${PRODUCT_LINE} Find a Solana token and see which Packs you could open for it.`;
export const metadata: Metadata = { title, description, ...sharePreview(title, description) };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const query = await searchParams;
  if (query?.token !== undefined) {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) for (const entry of [value].flat()) params.append(name, entry);
    }
    const target = legacyMintPath(params);
    if (target) permanentRedirect(target);
    return <MintPage query={query} />;
  }
  return (
    <Suspense>
      <TokenFindScreen />
    </Suspense>
  );
}
