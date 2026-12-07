"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { looseBets } from "@/lib/looseBets";
import { listBets } from "@/lib/predict/store";
import { useWallet } from "./WalletContext";

const CardBets = lazy(() => import("./BetReceipt").then((m) => ({ default: m.CardBets })));

/** A Card's bets, with their reading code loaded only when this browser placed one with the Card: most Cards have none. */
export function CardBetsWhenAny({ card }: { card: string }) {
  const { wallet } = useWallet();
  const owner = wallet?.address;
  const [any, setAny] = useState(false);
  useEffect(() => {
    setAny(owner !== undefined && looseBets(listBets(owner), []).some((b) => b.card === card));
  }, [owner, card]);
  if (!any) return null;
  return (
    <Suspense fallback={null}>
      <CardBets card={card} />
    </Suspense>
  );
}
