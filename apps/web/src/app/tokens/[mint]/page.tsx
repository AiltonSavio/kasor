import { MintPage } from "@/components/tokens/MintPage";
import { tokenPageTitle } from "@/lib/brand";
import { NETWORK } from "@/lib/config";
import { sharePreview } from "@/lib/sharePreview";
import { communityPath } from "@/lib/tokenPack/community";
import { mintPath, mintProblem } from "@/lib/tokenPack/mintPath";
import { siteUrl } from "@/server/siteUrl";
import { canonicalPage } from "@/server/tokenPack/published";
import { metadata } from "../page";
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ mint: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function tokenQuery({ params, searchParams }: Props) {
  const [{ mint }, query] = await Promise.all([params, searchParams]);
  return { ...query, token: query.token === undefined ? mint : [mint, ...[query.token].flat()] };
}

export async function generateMetadata(props: Props) {
  const query = await tokenQuery(props);
  if (typeof query.token !== "string" || mintProblem(query)) return metadata;
  const mint = query.token;
  const [page, metadataBase] = await Promise.all([canonicalPage(mint), siteUrl()]);
  const title = tokenPageTitle();
  const description = String(metadata.description);
  const url = mintPath(mint);
  const base = { ...metadata, title, metadataBase, alternates: { canonical: url } };
  const preview = page
    ? sharePreview(
        title,
        description,
        `${communityPath(page.id)}/opengraph-image?network=${NETWORK}&mint=${mint}&v=${page.revision}`,
      )
    : sharePreview(title, description);
  return { ...base, ...preview, openGraph: { ...preview.openGraph, url } };
}

export default async function Page(props: Props) {
  return <MintPage query={await tokenQuery(props)} />;
}
