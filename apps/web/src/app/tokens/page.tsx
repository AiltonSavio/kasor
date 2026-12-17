import type { Metadata } from "next";
import { Suspense } from "react";
import { TokensScreen } from "@/components/tokens/TokenScreens";
import { PRODUCT_NAME } from "@/lib/brand";
import { sharePreview } from "@/lib/sharePreview";

const title = `Tokens · ${PRODUCT_NAME}`;
const description =
  "Solana tokens on Kasor: each one's price and market cap, the Packs opened for it, their volume and what its owner earned.";
export const metadata: Metadata = { title, description, ...sharePreview(title, description) };

export default function Page() {
  return (
    <Suspense>
      <TokensScreen />
    </Suspense>
  );
}
