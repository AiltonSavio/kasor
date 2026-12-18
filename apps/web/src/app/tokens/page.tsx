import type { Metadata } from "next";
import { Suspense } from "react";
import { TokensScreen } from "@/components/tokens/TokenScreens";
import { pageTitle } from "@/lib/linkPreview";
import { sharePreview } from "@/lib/sharePreview";

const title = pageTitle("Tokens");
const description =
  "Solana tokens on Kasor: each one's price and market cap, the Packs opened for it and their volume.";
export const metadata: Metadata = { title, description, ...sharePreview(title, description) };

export default function Page() {
  return (
    <Suspense>
      <TokensScreen />
    </Suspense>
  );
}
