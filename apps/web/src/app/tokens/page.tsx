import type { Metadata } from "next";
import { Suspense } from "react";
import { TokenFindScreen } from "@/components/tokens/TokenScreens";
import { HOME_TITLE, PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";
import { sharePreview } from "@/lib/sharePreview";

const title = `${HOME_TITLE} · ${PRODUCT_NAME}`;
const description = `${PRODUCT_LINE} Find a Solana token and see which Packs you could open for it.`;
export const metadata: Metadata = { title, description, ...sharePreview(title, description) };

export default function Page() {
  return (
    <Suspense>
      <TokenFindScreen />
    </Suspense>
  );
}
