"use client";

import { useState } from "react";
import { groupPositions } from "@/lib/pm/holdings";
import { POSITIONS, PREDICTIONS } from "@/lib/routes";
import { YourPositions } from "./PositionsScreen";
import { MarketFeed, MarketsSkeleton, PredictionsHead, type PredictionsView } from "./PredictionsBoard";
import { SiteHeader } from "./SiteHeader";
import { useWalletHoldings } from "./useWalletHoldings";
import { useWallet } from "./WalletContext";

/** Predictions: the markets, or the Player's positions; each has its own address, switched in place. */
export function PredictionsScreen({ view: opened = "markets" }: { view?: PredictionsView }) {
  const { wallet, restoring, openConnect } = useWallet();
  const [view, setView] = useState(opened);
  const holdings = useWalletHoldings(wallet?.address);
  const groups = holdings && groupPositions(holdings.held);
  const show = (next: PredictionsView) => {
    setView(next);
    window.history.replaceState(null, "", next === "positions" ? POSITIONS : PREDICTIONS);
  };
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsHead
          view={view}
          positions={groups && groups.toClaim.length + groups.open.length}
          onView={show}
        />
        {view === "positions" ? (
          <YourPositions
            owner={wallet?.address}
            restoring={restoring}
            holdings={holdings}
            connect={openConnect}
          />
        ) : !wallet && restoring ? (
          <MarketsSkeleton />
        ) : (
          <MarketFeed />
        )}
      </main>
    </div>
  );
}
