import { becomesOursAt, formatDay } from "@/lib/becomesOurs";
import { formatDeadline } from "@/lib/borrow";
import { titleSize } from "@/lib/cardName";
import type { OpenLoan } from "@/lib/loans";
import { formatOwed, formatUsdc } from "@/lib/money";
import { positionState } from "@/lib/position";
import { betSummary, type StoredBet } from "@/lib/predict/store";
import { claimLabel } from "@/lib/predict/words";
import type { BetRead } from "@/lib/predictRun";
import type { Receipt } from "@/lib/receipts";
import { useCardNames } from "@/lib/useCardNames";
import { BetPanel, isSimulated, MarketClosesTile } from "./BetPanel";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { Countdown } from "./Countdown";
import { DeadlineInfo } from "./DeadlineInfo";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { PinnedBar } from "./PinnedBar";
import { Tile } from "./Tile";

type Props = {
  name: string;
  imageUrl?: string;
  loan: OpenLoan;
  bet: StoredBet;
  read: BetRead;
  /** The borrow's transaction, when this browser kept it. */
  receipt?: Receipt;
  now: bigint;
  isPlayer: boolean;
  busy?: string;
  error?: string;
  steps?: React.ReactNode;
  facts?: React.ReactNode;
  onClaim: () => void;
  onReclaim: () => void;
  /** A line under Repay (ticket 113: any token pays the rest). */
  repayNote?: React.ReactNode;
  onGiveUp: () => void;
};

/** A Card on loan with a bet on a prediction market: the same page as a perp's, with the bet's own facts and states. */
export function PredictionLoan(p: Props) {
  const nameOf = useCardNames([{ card: p.loan.card, name: p.name }]);
  const name = nameOf(p.loan.card, p.name);
  const { loan, bet, read } = p;
  const owed = loan.principal + loan.fee;
  const left = loan.deadline - p.now;
  const oursAt = becomesOursAt(loan.windowEnd, loan.drawnAt);
  const glow = read.figures.pnlUsd === null ? undefined : positionState(read.figures.pnlUsd);
  const f = read.figures;

  return (
    <div className="card-page">
      <div className="card-page-grid">
        <CardStage>
          <CardZoom card={loan.card} url={p.imageUrl} name={name}>
            <GlowSlab card={loan.card} url={p.imageUrl} name={name} state={glow} />
          </CardZoom>
        </CardStage>

        <div className="card-page-body perp-body">
          <h1 className={`card-title perp-name title-${titleSize(name)}`} title={name}>
            {name}
          </h1>

          <BetPanel bet={bet} read={read} now={p.now} loanOpen />

          <div className="stat-row">
            {bet.kind === "failed" ? null : (
              <MarketClosesTile closeTime={betSummary(bet).closeTime} now={p.now} />
            )}
            <Tile
              label="Repay by"
              value={formatDeadline(loan.deadline)}
              below={
                <Countdown
                  kind="loan"
                  endsAt={Number(loan.deadline)}
                  startsAt={Number(loan.drawnAt)}
                  size="tile"
                />
              }
              info={
                <DeadlineInfo
                  floor={loan.floor}
                  owed={owed}
                  oursOn={formatDay(oursAt)}
                  overdue={left <= 0n}
                />
              }
            />
            <Tile
              label={p.isPlayer ? "You owe" : "Loan balance"}
              wide
              value={formatOwed(owed)}
              info={
                <ExplorerLink
                  signature={p.receipt?.signature}
                  network={p.receipt?.network ?? "devnet"}
                  what="borrow"
                />
              }
            />
          </div>

          {left <= 0n ? (
            <section className="overdue" aria-labelledby="overdue-title">
              <h2 id="overdue-title" className="overdue-title">
                The automatic sale has not gone through
              </h2>
              <p className="overdue-text">
                You owe {formatOwed(owed)}. Repay with USDC to keep the Card, or sell it for what Collector
                Crypt offers. If neither happens, the Card becomes ours on {formatDay(oursAt)}.
              </p>
            </section>
          ) : null}
          {p.steps}
          {p.facts}
          {!p.isPlayer ? (
            <p className="muted">Connect the wallet that borrowed to repay with USDC or sell this Card.</p>
          ) : null}
          <PinnedBar className="action-bar">
            {p.error ? (
              <p className="error" role="alert">
                {p.error}
              </p>
            ) : null}
            {read.canClaim ? (
              <Button
                variant="primary"
                disabled={!p.isPlayer || p.busy !== undefined}
                onClick={p.onClaim}
                pending={p.busy === "claim"}
              >
                {p.busy === "claim"
                  ? "Claiming"
                  : claimLabel(formatUsdc(f.paysIfRightUsd ?? 0n), isSimulated(bet))}
              </Button>
            ) : null}
            <Button
              pending={p.busy === "reclaim"}
              variant={read.canClaim ? "secondary" : "primary"}
              disabled={!p.isPlayer || p.busy !== undefined}
              onClick={p.onReclaim}
            >
              {p.busy === "reclaim" ? "Repaying" : `Repay with USDC (${formatOwed(owed)})`}
            </Button>
            {p.repayNote}
            <Button
              variant="destructive"
              disabled={!p.isPlayer || p.busy !== undefined}
              onClick={p.onGiveUp}
              pending={p.busy === "settle"}
            >
              {p.busy === "settle" ? "Selling your Card" : "Sell Card to repay"}
            </Button>
          </PinnedBar>
        </div>
      </div>
    </div>
  );
}
