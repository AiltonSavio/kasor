import type { Metadata } from "next";
import { Suspense } from "react";
import { TokenFindScreen } from "@/components/tokens/TokenScreens";
import { HOME_TITLE, PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: `${HOME_TITLE} · ${PRODUCT_NAME}`,
  description: `${PRODUCT_LINE} Find a Solana token and see which Packs you could open for it.`,
};

export default function Page() {
  return (
    <Suspense>
      <TokenFindScreen />
    </Suspense>
  );
}
