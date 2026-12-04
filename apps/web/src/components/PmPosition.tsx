"use client";

import { NETWORK } from "@/lib/config";
import type { LoanRef } from "@/lib/loanRef";
import { sideWon } from "@/lib/pm/market";
import type { Position } from "@/lib/pm/position";
import { POSITIONS } from "@/lib/routes";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import { PositionCard } from "./PositionCard";
import { type GivenRead, usePmPosition } from "./usePmPosition";

/** A bet's position as its market's card, with the way to it on Predictions; Claim only where the winnings are paid. */
export function PmPosition({
  position,
  loan,
  given,
  payoutHere = true,
}: {
  position: Position;
  loan?: LoanRef;
  given?: GivenRead;
  payoutHere?: boolean;
}) {
  const { read, claim, busy, error, claimWinnings, canClaim } = usePmPosition(position, loan, given);
  const toClaim = payoutHere && read !== undefined && sideWon(position.side, read.winner) && read.amount > 0;
  return (
    <section className="pm-position" aria-label="Your bet">
      <ul className="pb-list pb-list-one pos-list">
        <PositionCard
          market={position.market}
          title={read?.title ?? position.title}
          side={position.side}
          read={read}
          now={Math.floor(Date.now() / 1000)}
          claim={claim}
          busy={busy}
          canClaim={canClaim}
          error={error}
          onClaim={payoutHere ? claimWinnings : undefined}
          lead={toClaim}
        />
      </ul>
      {loan && !position.signature ? (
        <p className="muted pm-position-note">
          We could not confirm this bet's swap: the shares shown are this wallet's.
        </p>
      ) : null}
      <p className="pm-position-links">
        <Button size="small" href={POSITIONS}>
          See in Positions
        </Button>
        <ExplorerLink signature={position.signature} network={NETWORK} what="bet" />
      </p>
    </section>
  );
}
