"use client";

import { useState } from "react";
import { betWithOwnUsdc } from "@/lib/pm/position";
import { DirectBets, PredictionsTitle } from "./DirectBets";
import { PmWalletPositions } from "./PmWalletPositions";
import { MarketsSkeleton } from "./PredictionsBoard";
import { SiteHeader } from "./SiteHeader";
import { MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

/**
 * Predictions: a wallet bets its own USDC on a market, without a Card or Loan, and sees and claims its positions here.
 * With no wallet the markets are still shown.
 */
export function PredictionsScreen() {
  const { wallet, restoring, openConnect, openAccount, notifyFunded } = useWallet();
  const { balance } = useFunds();
  const [placed, setPlaced] = useState(0);
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsTitle balance={balance} />
        {!wallet && restoring ? (
          <MarketsSkeleton />
        ) : (
          <>
            {/* one list before and after connecting, so the market and side a Player picked while looking are kept */}
            <DirectBets
              {...(wallet
                ? {
                    balance,
                    // the devnet footer strip is not shown here: the account dialog holds the devnet USDC button
                    getUsdc: MAINNET ? undefined : () => openAccount(),
                    onBet: async (pick, amount) => {
                      const result = await betWithOwnUsdc(wallet, pick, amount);
                      if (result.placed || result.maybe) {
                        setPlaced((n) => n + 1);
                        notifyFunded();
                      }
                      return result;
                    },
                  }
                : { connect: openConnect })}
            />
            {wallet && <PmWalletPositions rows key={`${wallet.address}:${placed}`} owner={wallet.address} />}
          </>
        )}
      </main>
    </div>
  );
}
