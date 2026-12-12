import type { Metadata } from "next";
import { Suspense } from "react";
import { TokenCheckout } from "@/components/tokens/TokenCheckout";

export const metadata: Metadata = {
  title: "Buy a Pack for a token · Kasor",
  description: "Rip one Pack, keep the Card or sell it and receive the token in your own wallet.",
};

export default async function Page({ params }: { params: Promise<{ mint: string; code: string }> }) {
  const { mint, code } = await params;
  return (
    <Suspense>
      <TokenCheckout key={`${mint}/${code}`} mint={mint} code={code} />
    </Suspense>
  );
}
