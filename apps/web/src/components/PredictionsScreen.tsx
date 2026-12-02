"use client";

import { useState } from "react";
import { betWithOwnUsdc } from "@/lib/pm/position";
import { DirectBets, PredictionsTitle } from "./DirectBets";
import { PmWalletPositions } from "./PmWalletPositions";
import { MarketsSkeleton } from "./PredictionsBoard";
import { SiteHeader } from "./SiteHeader";
import { useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

/**
 * Predictions: a wallet bets its own USDC on a market, without a Card or Loan, and sees and claims its positions here.
 * With no wallet the markets are still shown.
 */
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
            // a visitor looks before connecting: the markets and their prices, with the bet's button connecting a wallet
            <DirectBets
              balance={undefined}
              connect={openConnect}
              onBet={async () => ({ placed: false, maybe: false })}
            />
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
