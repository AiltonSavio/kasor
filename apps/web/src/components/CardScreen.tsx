"use client";

import { address } from "@solana/kit";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBuyback, stashedReveal } from "@/lib/cardData";
import type { Reveal } from "@/lib/flow";
import { fetchLoanForCard, type OpenLoan } from "@/lib/loans";
import { CARDS } from "@/lib/routes";
import { fetchCardInfo } from "@/lib/useYours";
import { LoanView } from "./LoanView";
import { OwnedCard } from "./OwnedCard";
import { SiteHeader } from "./SiteHeader";
import { useWallet } from "./WalletContext";

type Loaded =
  | { kind: "loan"; loan: OpenLoan }
  | { kind: "owned"; reveal: Reveal; resume: boolean; borrowable: boolean }
  | { kind: "other" };

/**
 * One address per Card, `/cards/<card>`: a Card with a Loan shows the live Card, a Card the wallet holds shows its
 * slab, Buyback Price and the choices, and anything else (sold, returned, not yours) shows what happened.
 */
export function CardScreen({ card }: { card: string }) {
  const { wallet } = useWallet();
  const viewer = wallet?.address;
  const [loaded, setLoadedNow] = useState<Loaded>();
  const [failed, setFailed] = useState(false);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++latest.current; // a slower, older read must not replace a newer one
    const setLoaded = (next: Loaded) => {
      if (ticket === latest.current) setLoadedNow(next);
    };
    try {
      const cardAddress = address(card);
      const loan = await fetchLoanForCard(cardAddress);
      if (loan?.state === "drawn") return setLoaded({ kind: "loan", loan });
      const info = await fetchCardInfo(cardAddress);
      const stashed = stashedReveal(card);
      const buyback = await fetchBuyback(card);
      // A Card that is not a Core asset has no owner we can read here: the Reveal kept after the rip says it is the Player's.
      const mine = loan
        ? loan.player === viewer
        : info.core
          ? info.owner === viewer
          : stashed !== undefined && viewer !== undefined;
      if (!mine || !buyback?.available) {
        // not the viewer's Card, or no buyback left: the loan view says what it can
        return setLoaded({ kind: "other" });
      }
      setLoaded({
        kind: "owned",
        resume: loan?.state === "deposited",
        borrowable: info.core,
        reveal: {
          packType: "",
          buyback: buyback.price,
          buybackEndsAt: buyback.expiresAt,
          card: {
            address: card,
            name: info.name,
            imageUrl: info.imageUrl ?? stashed?.card.imageUrl,
            insuredValue: stashed?.card.insuredValue,
            rarity: stashed?.card.rarity,
          },
        },
      });
    } catch {
      if (ticket === latest.current) setFailed(true);
    }
  }, [card, viewer]);

  useEffect(() => {
    setLoadedNow(undefined);
    void load();
  }, [load]);

  return (
    <div className="page">
      <SiteHeader />
      {failed ? (
        <main className="screen">
          <h1 className="title">Could not read this Card</h1>
          <p className="subtitle">Try again in a moment.</p>
          <div className="actions">
            <Link className="btn secondary" href={CARDS}>
              Your Cards
            </Link>
          </div>
        </main>
      ) : !loaded ? (
        <main className="screen">
          <h1 className="title">Card</h1>
          <p className="subtitle" aria-live="polite">
            Reading the Card from the chain
          </p>
        </main>
      ) : loaded.kind === "owned" ? (
        <OwnedCard
          reveal={loaded.reveal}
          resume={loaded.resume}
          borrowable={loaded.borrowable}
          onChanged={() => void load()}
        />
      ) : (
        <LoanView card={card} />
      )}
    </div>
  );
}
