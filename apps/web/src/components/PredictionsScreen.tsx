"use client";

import { PmWalletPositions } from "./PmWalletPositions";
import { MarketFeed, MarketsSkeleton, PredictionsTitle } from "./PredictionsBoard";
import { SiteHeader } from "./SiteHeader";
import { useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

export function PredictionsScreen() {
  const { wallet, restoring } = useWallet();
  const { balance } = useFunds();
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsTitle balance={balance} />
        {!wallet && restoring ? <MarketsSkeleton /> : <MarketFeed />}
        {wallet && <PmWalletPositions rows key={wallet.address} owner={wallet.address} />}
      </main>
    </div>
  );
}
