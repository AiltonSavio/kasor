"use client";

import { useWalletHoldings } from "@/lib/data/positions";
import type { HeldPosition, Holding } from "@/lib/pm/holdings";
import { PmPosition } from "./PmPosition";
import { PositionCard } from "./PositionCard";
import { usePmPosition } from "./usePmPosition";

/** One side the wallet holds, read from Solana and drawn as its market's card, with Claim once it has won. */
export function HoldingCard({
  position,
  lead,
}: {
  position: Holding & Pick<HeldPosition, "loan"> & { owner: string };
  lead?: boolean;
}) {
  const { read, claim, busy, error, claimWinnings, canClaim } = usePmPosition(position, position.loan);
  return (
    <PositionCard
      market={position.market}
      title={position.title}
      side={position.side}
      read={read}
      now={Math.floor(Date.now() / 1000)}
      claim={claim}
      busy={busy}
      canClaim={canClaim}
      error={error}
      onClaim={claimWinnings}
      loan={position.loan}
      lead={lead}
    />
  );
}

export function PmWalletPositions({
  owner,
  rows,
  only,
  payoutHere = true,
}: {
  owner: string;
  only?: string;
  rows?: boolean;
  payoutHere?: boolean;
}) {
  const result = useWalletHoldings(owner);
  if (!result) return null;
  if (result.failed)
    return <p role="status">Other prediction positions could not be read from your wallet.</p>;
  const holdings = result.unlinked.filter((h) => only === undefined || h.market === only);
  if (rows)
    return holdings.length === 0 ? null : (
      <section className="pos-section" aria-labelledby="pos-heading">
        <h2 id="pos-heading" className="predict-heading">
          {only ? "Your bet" : "Your positions"}
        </h2>
        <ul className="pb-list pos-list">
          {holdings.map((h) => (
            <HoldingCard key={h.market + h.side} position={{ ...h, owner }} />
          ))}
        </ul>
      </section>
    );
  return holdings.map((h) => (
    <PmPosition key={h.market + h.side} position={{ ...h, owner }} payoutHere={payoutHere} />
  ));
}
