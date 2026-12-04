"use client";

import { groupPositions } from "@/lib/pm/holdings";
import { MarketFeed, MarketsSkeleton, PredictionsTitle } from "./PredictionsBoard";
import { SiteHeader } from "./SiteHeader";
import { useWalletHoldings } from "./useWalletHoldings";
import { useWallet } from "./WalletContext";

export function PredictionsScreen() {
  const { wallet, restoring } = useWallet();
  const holdings = useWalletHoldings(wallet?.address);
  const groups = holdings && groupPositions(holdings.held);
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsTitle positions={groups && groups.toClaim.length + groups.open.length} />
        {!wallet && restoring ? <MarketsSkeleton /> : <MarketFeed />}
      </main>
    </div>
  );
}
