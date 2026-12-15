import Link from "next/link";
import { NETWORK } from "@/lib/config";
import type { LoanRef } from "@/lib/loanRef";
import { formatUsdc } from "@/lib/money";
import { closesCountdown } from "@/lib/pm/bets";
import { marketDisplay } from "@/lib/pm/display";
import { type PmSide, sideWon } from "@/lib/pm/market";
import type { SubjectKind } from "@/lib/pm/outside";
import type { PositionRead } from "@/lib/pm/positionRead";
import { betPath, marketPath } from "@/lib/routes";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import { chancePercent, MarketPicture, VenueChip } from "./MarketCard";
import { SkLine } from "./Skeletons";

const shares = (micro: number) => (micro / 1e6).toLocaleString("en-GB", { maximumFractionDigits: 2 });

/** The chance of the side held, from what one of its shares is worth now. */
function heldChance(read: PositionRead): number | undefined {
  return read.amount <= 0 ? undefined : read.worth / read.amount;
}

/** A Player's position, drawn as its market's card: the side and its shares in place of the prices, Claim on a win. */
export function PositionCard({
  market,
  title,
  side,
  read,
  now,
  claim,
  busy,
  canClaim,
  error,
  onClaim,
  loan,
  lead = false,
  simulated,
}: {
  market: string;
  title: string;
  side: PmSide;
  read: PositionRead | undefined;
  now: number;
  claim?: string;
  busy: boolean;
  canClaim: boolean;
  error?: string;
  /** Absent where the winnings are not taken here (a Loan's bet, collected with the Repay). */
  onClaim?: () => void;
  loan?: LoanRef;
  /** A win still to claim: drawn as the lead market card, with Claim under it. */
  lead?: boolean;
  /** A bet on a World preview market: drawn with its subject, marked, and a link only while its market is open. */
  simulated?: { kind: SubjectKind; linked: boolean };
}) {
  const { short, category, art } = marketDisplay(
    { market, title, ...(simulated ? { outside: { kind: simulated.kind } } : {}) },
    now,
  );
  const won = read !== undefined && sideWon(side, read.winner);
  const chance = read && read.winner === 0 ? heldChance(read) : undefined;
  const meta = !read
    ? undefined
    : read.winner !== 0
      ? "Ended"
      : now >= read.end
        ? "Waiting for the result"
        : `Closes in ${closesCountdown(read.end, now)}`;
  const face = (
    <>
      <MarketPicture category={category} art={art} />
      <span className="mk-title">
        {simulated && <VenueChip />}
        {short}
      </span>
      {lead ? null : <span className="mk-meta">{meta ?? <SkLine width="40%" />}</span>}
    </>
  );
  const sideTag = <span className={`pos-card-side ${side}`}>{side === "yes" ? "Yes" : "No"}</span>;
  return (
    <li
      className={`mk pos-card${lead ? " lead" : ""}${loan && !lead ? " has-loan" : ""}`}
      aria-busy={read ? undefined : true}
    >
      {simulated && !simulated.linked ? (
        <div className="mk-open">{face}</div>
      ) : (
        <Link className="mk-open" href={marketPath(market)}>
          {face}
        </Link>
      )}
      <span className="mk-odds">
        {!read ? (
          <span className="mk-chance">
            <SkLine width="2.2em" />
          </span>
        ) : read.winner === 0 ? (
          chance !== undefined && (
            <>
              <span className="mk-chance">{chancePercent(chance)}</span>
              <span className="mk-chance-word">chance of {side === "yes" ? "Yes" : "No"}</span>
            </>
          )
        ) : (
          <span className={`pos-card-result ${won ? "tone-profit" : "muted"}`}>
            {won ? (read.amount > 0 ? "Won" : "Claimed") : "Lost"}
          </span>
        )}
      </span>
      {loan && (
        <Link className="pos-card-loan" href={betPath(loan)}>
          From a Loan
        </Link>
      )}
      {lead ? (
        <p className="pos-card-foot">
          {sideTag}
          {read && <span className="pos-card-shares">{shares(read.amount)} shares</span>}
        </p>
      ) : (
        <p className={`pos-bar ${side}`}>
          {sideTag}
          <span className="pos-card-shares">
            {read ? (
              `${shares(read.amount)} shares · worth ${formatUsdc(BigInt(read.worth))}`
            ) : (
              <SkLine width="60%" />
            )}
          </span>
        </p>
      )}
      {onClaim && won && read.amount > 0 && (
        <Button
          variant="primary"
          className="pos-card-claim"
          disabled={busy || !canClaim}
          pending={busy}
          pendingLabel="Claiming…"
          onClick={onClaim}
        >
          {`Claim ${formatUsdc(BigInt(read.amount))}`}
        </Button>
      )}
      {claim && (
        <p className="pos-card-note">
          <ExplorerLink signature={claim} network={NETWORK} what="winning payout" />
        </p>
      )}
      {error && (
        <p className="pos-card-note" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
