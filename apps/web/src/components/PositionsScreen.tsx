"use client";

import type { ReactNode } from "react";
import { groupPositions, type HeldPosition } from "@/lib/pm/holdings";
import { PREDICTIONS } from "@/lib/routes";
import { Button } from "./Button";
import { MarketCardSkeleton } from "./MarketCard";
import { HoldingCard } from "./PmWalletPositions";
import type { WalletHoldings } from "./useWalletHoldings";

const GROUPS = [
  { key: "toClaim", title: "To claim" },
  { key: "open", title: "Open" },
  { key: "ended", title: "Ended" },
] as const;

/** Positions grouped as winnings to claim (drawn as lead cards), open markets and sides that lost. */
export function PositionGroups<P extends Pick<HeldPosition, "market" | "side" | "winner">>({
  held,
  card,
}: {
  held: readonly P[];
  card: (position: P, lead: boolean) => ReactNode;
}) {
  const groups = groupPositions(held);
  return GROUPS.map(({ key, title }) =>
    groups[key].length === 0 ? null : (
      <section key={key} className="pos-section" aria-labelledby={`pos-${key}`}>
        <h2 id={`pos-${key}`} className="predict-heading">
          {title}
        </h2>
        <ul className="pb-list pos-list">{groups[key].map((p) => card(p, key === "toClaim"))}</ul>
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
    <div className="cards-empty mk-empty">
      {/* biome-ignore lint/performance/noImgElement: static art, sized by its container */}
      <img className="mk-empty-art" src="/predictions/no-positions.webp" alt="" draggable={false} />
      <p className="empty-line" role="status">
        No positions yet.
      </p>
      <Button href={PREDICTIONS} variant="primary" size="compact">
        See the markets
      </Button>
    </div>
  );
}

/** The Player's positions on the Predictions screen: a wallet to connect, the read, or the groups of cards. */
export function YourPositions({
  owner,
  restoring,
  holdings,
  connect,
}: {
  owner: string | undefined;
  restoring: boolean;
  holdings: WalletHoldings | undefined;
  connect: () => void;
}) {
  if (!owner)
    return restoring ? (
      <PositionsSkeleton />
    ) : (
      <div className="positions-none">
        <p>Connect a wallet to see your positions.</p>
        <Button variant="primary" size="compact" onClick={connect} aria-haspopup="dialog">
          Connect wallet
        </Button>
      </div>
    );
  if (!holdings) return <PositionsSkeleton />;
  if (holdings.failed) return <p role="status">Your positions could not be read. Try again in a moment.</p>;
  if (holdings.held.length === 0) return <NoPositions />;
  return (
    <PositionGroups
      held={holdings.held}
      card={(p, lead) => <HoldingCard key={p.market + p.side} position={{ ...p, owner }} lead={lead} />}
    />
  );
}
