"use client";

import { notFound } from "next/navigation";
import { use } from "react";
import { CheckoutView } from "@/components/checkout/CheckoutView";
import { TokenPaySheet } from "@/components/TokenPaySheet";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { swapsOn } from "@/lib/tokenSwap";
import { CHECKOUT_FIXTURES } from "../fixtures";

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const fixture = CHECKOUT_FIXTURES[use(params).state];
  if (!fixture || networkHides(NETWORK, "checkout")) notFound();
  const network = fixture.network ?? "devnet";
  return (
    <>
      {fixture.sheet ? (
        <TokenPaySheet
          open
          swaps={swapsOn(network)}
          state={fixture.sheet}
          onPick={() => {}}
          onBack={() => {}}
          onSwap={() => {}}
          onRetry={() => {}}
          onClose={() => {}}
        />
      ) : null}
      <CheckoutView app={fixture.app} screen={fixture.screen} network={network} />
    </>
  );
}
