import type { Metadata } from "next";
import { permanentRedirect, redirect } from "next/navigation";
import { Suspense } from "react";
import { TokenFindScreen } from "@/components/tokens/TokenFindScreen";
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
    const tokens = params.getAll("token");
    const first = tokens[0] || "invalid";
    const rest = new URLSearchParams(params);
    rest.delete("token");
    for (const extra of tokens.slice(1)) rest.append("token", extra);
    const qs = rest.toString();
    // Temporary redirect keeps home free of MintStore and its stylesheet while /tokens/[mint] renders NotAMint.
    redirect(`/tokens/${encodeURIComponent(first)}${qs ? `?${qs}` : ""}`);
  }
  return (
    <Suspense>
      <TokenFindScreen />
    </Suspense>
  );
}
