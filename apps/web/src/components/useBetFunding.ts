"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { type PressTarget, pressOnArrival } from "@/lib/arrivalPress";
import type { Limits } from "@/lib/borrow";
import { readLimits } from "@/lib/chain";
import { NETWORK } from "@/lib/config";
import type { PaySource } from "@/lib/packSplit/pay";
import { cardsToBetWith } from "@/lib/pm/borrowToBet";
import type { Market } from "@/lib/pm/market";
import { ticketPath } from "@/lib/ticketAddress";
import { useYours } from "@/lib/useYours";
import type { BetFunding } from "./useBet";
import { useWallet } from "./WalletContext";

/**
 * The Player's Cards that can pay for a bet on this market. A bet paid by a Card is placed by that Card's own Borrow:
 * the sheet opens the Card's ticket on this market and side, and the ticket presses Place bet on arrival.
 */
export function useBetFunding(
  market: Market | undefined,
  now: number,
): { funding: BetFunding | undefined; reading: boolean } {
  const { wallet } = useWallet();
  const router = useRouter();
  const { yours, error } = useYours(wallet?.address);
  const [limits, setLimits] = useState<Limits | "failed">();
  const [source, setSource] = useState<PaySource>({ kind: "wallet" });
  useEffect(() => {
    if (!wallet) return;
    let live = true;
    readLimits().then(
      (read) => live && setLimits(read.limits),
      () => live && setLimits("failed"),
    );
    return () => {
      live = false;
    };
  }, [wallet]);
  if (!wallet || !market || limits === "failed" || error) return { funding: undefined, reading: false };
  if (!limits || !yours) return { funding: undefined, reading: true };
  const cards = cardsToBetWith({ cards: yours.held, limits, market, now, network: NETWORK });
  const chosen =
    source.kind === "card" ? cards.find((c) => c.reveal.card.address === source.card) : undefined;
  const funding: BetFunding = {
    cards,
    chosen,
    pick: setSource,
    limits,
    borrow(card, pick, amount) {
      const { address, imageUrl, name } = card.reveal.card;
      const target: PressTarget = { tab: "predictions", market: pick.market, side: pick.side };
      pressOnArrival(address, target, { price: amount, imageUrl, name, side: pick.side });
      router.push(ticketPath(address, target));
    },
  };
  return { funding, reading: false };
}
