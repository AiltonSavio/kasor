"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { groupPositions, type HeldPosition } from "@/lib/pm/holdings";
import { PREDICTIONS } from "@/lib/routes";
import { Button } from "./Button";
import { MarketCardSkeleton } from "./MarketCard";
import { HoldingCard } from "./PmWalletPositions";
import { SiteHeader } from "./SiteHeader";
import { useWalletHoldings } from "./useWalletHoldings";
import { useWallet } from "./WalletContext";

const GROUPS = [
  { key: "toClaim", title: "To claim" },
  { key: "open", title: "Open" },
  { key: "ended", title: "Ended" },
] as const;

/** The positions page's frame: back to the markets, the title, then its state. */
export function PositionsPage({ children }: { children: ReactNode }) {
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen positions-screen">
        <div className="positions-head">
          <Link href={PREDICTIONS} className="back-arrow" aria-label="Back to the markets">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </Link>
          <h1 className="terms-title">Your positions</h1>
        </div>
        {children}
      </main>
    </div>
  );
}

/** Positions grouped as winnings to claim, open markets and sides that lost; each drawn by `card`. */
export function PositionGroups<P extends Pick<HeldPosition, "market" | "side" | "winner">>({
  held,
  card,
}: {
  held: readonly P[];
  card: (position: P) => ReactNode;
}) {
  const groups = groupPositions(held);
  return GROUPS.map(({ key, title }) =>
    groups[key].length === 0 ? null : (
      <section key={key} className="pos-section" aria-labelledby={`pos-${key}`}>
        <h2 id={`pos-${key}`} className="predict-heading">
          {title}
        </h2>
        <ul className="pb-list pos-list">{groups[key].map(card)}</ul>
      </section>
    ),
  );
}

export function PositionsSkeleton() {
  return (
    <section className="pb-list" aria-busy="true" aria-label="Reading your positions">
      <MarketCardSkeleton />
      <MarketCardSkeleton />
    </section>
  );
}

export function NoPositions() {
  return (
    <div className="positions-none">
      <p role="status">No positions yet.</p>
      <Button href={PREDICTIONS} size="compact">
        See the markets
      </Button>
    </div>
  );
}

export function PositionsScreen() {
  const { wallet, restoring, openConnect } = useWallet();
  const holdings = useWalletHoldings(wallet?.address);
  return (
    <PositionsPage>
      {!wallet && restoring ? (
        <PositionsSkeleton />
      ) : !wallet ? (
        <div className="positions-none">
          <p>Connect a wallet to see your positions.</p>
          <Button variant="primary" size="compact" onClick={openConnect} aria-haspopup="dialog">
            Connect wallet
          </Button>
        </div>
      ) : !holdings ? (
        <PositionsSkeleton />
      ) : holdings.failed ? (
        <p role="status">Your positions could not be read. Try again in a moment.</p>
      ) : holdings.held.length === 0 ? (
        <NoPositions />
      ) : (
        <PositionGroups
          held={holdings.held}
          card={(p) => <HoldingCard key={p.market + p.side} position={{ ...p, owner: wallet.address }} />}
        />
      )}
    </PositionsPage>
  );
}
