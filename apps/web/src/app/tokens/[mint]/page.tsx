import type { Metadata } from "next";
import { TokenPacksScreen } from "@/components/tokens/TokenScreens";

export const metadata: Metadata = {
  title: "Packs for a token · Kasor",
  description: "The Packs you could open for this Solana token, and why each is available or not.",
};

export default async function Page({ params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  return <TokenPacksScreen key={mint} mint={mint} />;
}
