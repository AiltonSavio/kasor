import { MintPage } from "@/components/tokens/MintPage";
import { PRODUCT_NAME, tokenPageTitle } from "@/lib/brand";
import { NETWORK } from "@/lib/config";
import { communityPath } from "@/lib/tokenPack/community";
import { mintPath, mintProblem } from "@/lib/tokenPack/mintPath";
import { siteUrl } from "@/server/siteUrl";
import { canonicalPage } from "@/server/tokenPack/published";
import Discovery, { metadata } from "./tokens/page";
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  if (typeof query.token !== "string" || mintProblem(query)) return metadata;
  const page = await canonicalPage(query.token);
  if (!page) return { ...metadata, title: tokenPageTitle() };
  const title = `${page.draft.title} · ${PRODUCT_NAME}`;
  return {
    metadataBase: await siteUrl(),
    title,
    description: page.draft.intro || metadata.description,
    openGraph: {
      title,
      url: mintPath(query.token),
      images: [
        `${communityPath(page.id)}/opengraph-image?network=${NETWORK}&mint=${query.token}&v=${page.revision}`,
      ],
    },
  };
}
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const query = await searchParams;
  if (query?.token !== undefined) return <MintPage query={query} />;
  return <Discovery />;
}
