import { LegacyMint } from "@/components/tokens/LegacyMint";
import { resolveLink } from "@/server/tokenPack/published";

export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const mint = await resolveLink((await params).id);
  return <LegacyMint mint={mint} query={query} />;
}
