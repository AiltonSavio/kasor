"use client";

import { useState } from "react";
import { betWithOwnUsdc } from "@/lib/pm/position";
import { Button } from "./Button";
import { DirectBets, PredictionsTitle } from "./DirectBets";
import { PmWalletPositions } from "./PmWalletPositions";
import { MarketsSkeleton } from "./PredictionsBoard";
import { SiteHeader } from "./SiteHeader";
import { useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

/** Predictions: a wallet bets its own USDC on a market, without a Card or Loan, and sees and claims its positions here. */
export function PredictionsScreen() {
  const { wallet, restoring, openConnect, notifyFunded } = useWallet();
  const { balance } = useFunds();
  const [placed, setPlaced] = useState(0);
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsTitle balance={balance} />
        {!wallet ? (
          restoring ? (
            <MarketsSkeleton />
          ) : (
            <div className="cards-empty">
              <p>Connect a wallet to bet.</p>
              <Button onClick={openConnect}>Connect wallet</Button>
            </div>
          )
        ) : (
          <>
            <DirectBets
              key={wallet.address}
              balance={balance}
              onBet={async (pick, amount) => {
                const result = await betWithOwnUsdc(wallet, pick, amount);
                if (result.placed || result.maybe) {
                  setPlaced((n) => n + 1);
                  notifyFunded();
                }
                return result;
              }}
            />
            <PmWalletPositions rows key={`${wallet.address}:${placed}`} owner={wallet.address} />
          </>
        )}
      </main>
    </div>
  );
}
