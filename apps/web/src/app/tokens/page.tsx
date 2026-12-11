import type { Metadata } from "next";
import { Suspense } from "react";
import { TokenFindScreen } from "@/components/tokens/TokenScreens";

export const metadata: Metadata = {
  title: "Open a Pack for a token · Kasor",
  description: "Find a Solana token and see which Packs you could open for it.",
};

export default function Page() {
  return (
    <Suspense>
      <TokenFindScreen />
    </Suspense>
  );
}
