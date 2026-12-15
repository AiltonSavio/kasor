import { LegacyMint } from "@/components/tokens/LegacyMint";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ mint: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <LegacyMint mint={(await params).mint} query={await searchParams} />;
}
