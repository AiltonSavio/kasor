"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { tokenBuyPath, tokenCheckoutPath } from "@/lib/routes";
import type { Published, Source } from "@/lib/tokenPack/community";
import { Button } from "../Button";
import { SiteHeader } from "../SiteHeader";
import { TokenCheckoutView } from "./TokenCheckoutView";
import { useTokenCheckout } from "./useTokenCheckout";

/** The checkout page: resumes one Pack's checkout for a token and shows its receipt. */
export function TokenCheckout({
  mint,
  code,
  community,
}: {
  mint: string;
  code: string;
  community?: { page: Published; source: Source };
}) {
  const params = useSearchParams();
  const router = useRouter();
  const checkout = useTokenCheckout({
    mint,
    code,
    community,
    session: params.get("session") ?? undefined,
    fromToken: params.get("from") === "mint",
    place: {
      resumeAt: (id) => {
        const resume = tokenCheckoutPath(mint, code, id);
        // Keep the branded checkout mounted through approval. A refresh can resume without the page.
        if (community) window.history.replaceState(null, "", resume);
        else router.replace(resume);
      },
    },
  });
  const { view, recover } = checkout;
  return (
    <div className="page">
      <SiteHeader />
      {checkout.tokenPaySheet}
      {recover && <Button onClick={recover}>Resume with wallet</Button>}
      <TokenCheckoutView
        compare
        {...view}
        on={{
          ...checkout.on,
          again: () => {
            checkout.forget();
            router.push(tokenBuyPath(view.mint, view.code ?? code));
          },
        }}
      />
    </div>
  );
}
