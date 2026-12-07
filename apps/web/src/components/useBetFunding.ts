"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { type PressTarget, pressOnArrival } from "@/lib/arrivalPress";
import type { Limits } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import type { PaySource } from "@/lib/packSplit/pay";
import { cardsToBetWith } from "@/lib/pm/borrowToBet";
import type { Market } from "@/lib/pm/market";
import { ticketPath } from "@/lib/ticketAddress";
import type { Yours } from "@/lib/useYours";
import type { BetFunding } from "./useBet";
import { useWallet } from "./WalletContext";

/**
 * The Player's Cards that can pay for a bet on this market. A bet paid by a Card is placed by that Card's own Borrow:
 * the sheet opens the Card's ticket on this market and side, and the ticket presses Place bet on arrival.
 *
 * Nothing is read, and the reading code is not loaded, until `wanted`: a Card could be chosen to pay. The first read is
 * kept for the screen's life.
 */
export function useBetFunding(
  market: Market | undefined,
  now: number,
  wanted: boolean,
): { funding: BetFunding | undefined; reading: boolean } {
  const { wallet } = useWallet();
  const router = useRouter();
  const player = wallet?.address;
  const [read, setRead] = useState<{ player: string; got: { yours: Yours; limits: Limits } | "failed" }>();
  const [source, setSource] = useState<PaySource>({ kind: "wallet" });
  const asked = wanted && market !== undefined;
  const held = read?.player === player ? read?.got : undefined;
  useEffect(() => {
    if (!player || !asked || held) return;
    let live = true;
    import("@/lib/pm/betFundingRead")
      .then(({ readBetFunding }) => readBetFunding(player))
      .then(
        (got) => live && setRead({ player, got }),
        () => live && setRead({ player, got: "failed" }),
      );
    return () => {
      live = false;
    };
  }, [player, asked, held]);
  if (!wallet || !market || held === "failed") return { funding: undefined, reading: false };
  if (!held) return { funding: undefined, reading: asked };
  const { yours, limits } = held;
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
