"use client";

import { usePathname } from "next/navigation";
import { useWalletHoldings } from "@/lib/data/positions";
import { groupPositions } from "@/lib/pm/holdings";
import { builder } from "@/lib/pm/settings";
import { POSITIONS, PREDICTIONS } from "@/lib/routes";
import { YourPositions } from "./PositionsScreen";
import { MarketFeed, PredictionsHead, type PredictionsView } from "./PredictionsBoard";
import { SiteHeader } from "./SiteHeader";
import { useWorldBets } from "./useWorldBets";
import { useWallet } from "./WalletContext";

/** Predictions: the markets, or the Player's positions; each has its own address, switched in place. */
export function PredictionsScreen() {
  const { wallet, restoring, openConnect } = useWallet();
  const view = usePathname() === POSITIONS ? "positions" : "markets";
  const shares = useWalletHoldings(wallet?.address);
  // A preview without a market creator still has World positions and no on-chain read to wait for.
  const holdings =
    !builder && wallet ? { owner: wallet.address, held: [], unlinked: [], closed: {} } : shares;
  const world = useWorldBets(wallet?.address);
  const groups = holdings && groupPositions([...world.held, ...holdings.held]);
  const show = (next: PredictionsView) => {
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
            simulated={{ bets: world.held, open: world.open }}
          />
        ) : (
          // The markets are the same for every visitor, so they never wait for the wallet.
          <MarketFeed />
        )}
      </main>
    </div>
  );
}
