import { LegacyMint } from "@/components/tokens/LegacyMint";
import { pageTitle } from "@/lib/linkPreview";
import { tokenLinkMetadata } from "@/server/tokenPack/linkMetadata";
import { resolveLink } from "@/server/tokenPack/published";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** An old shared link previews as the token page it leads to. */
export async function generateMetadata({ params, searchParams }: Props) {
  const [mint, { pack }] = await Promise.all([params.then(({ id }) => resolveLink(id)), searchParams]);
  return mint
    ? tokenLinkMetadata(mint, typeof pack === "string" ? pack : undefined)
    : { title: pageTitle("Token Packs") };
}

export default async function Page({ params, searchParams }: Props) {
  const query = await searchParams;
  const mint = await resolveLink((await params).id);
  return <LegacyMint mint={mint} query={query} />;
}
