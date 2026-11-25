import Link from "next/link";
import { becomesOursAt, formatDay } from "@/lib/becomesOurs";
import { formatDeadline } from "@/lib/borrow";
import { titleSize } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { formatCountdown } from "@/lib/live";
import type { OpenLoan } from "@/lib/loans";
import { formatUsdc } from "@/lib/money";
import { positionState } from "@/lib/position";
import { betSummary, type StoredBet } from "@/lib/predict/store";
import { formatCents } from "@/lib/predict/view";
import { describeBet } from "@/lib/predict/words";
import type { BetRead } from "@/lib/predictRun";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import { useCardNames } from "@/lib/useCardNames";
import { BigNumber } from "./BigNumber";
import { DeadlineInfo } from "./DeadlineInfo";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Pending } from "./Pending";
import { Pill } from "./Pill";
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
  onGiveUp: () => void;
};

const cents = (price: bigint | null) => (price === null ? "—" : formatCents(price));

/** A Card on loan with a bet on a prediction market: the same page as a perp's, with the bet's own facts and states. */
export function PredictionLoan(p: Props) {
  const nameOf = useCardNames([{ card: p.loan.card, name: p.name }]);
  const name = nameOf(p.loan.card, p.name);
  const { loan, bet, read } = p;
  const owed = loan.principal + loan.fee;
  const left = loan.deadline - p.now;
  const oursAt = becomesOursAt(loan.windowEnd, loan.drawnAt);
  const words = describeBet(read.state, read.figures.pnlUsd);
  const glow = read.figures.pnlUsd === null ? undefined : positionState(read.figures.pnlUsd);
  const summary = bet.kind === "failed" ? undefined : betSummary(bet);
  const f = read.figures;
  /** Only a bet placed through the API has a transaction of its own; a sandbox stand-in has none, so no link is shown for it. */
  const betSignature = bet.kind === "order" && bet.signature !== "" ? bet.signature : undefined;

  return (
    <div className="card-page">
      <div className="card-page-grid">
        <div className="card-page-slab">
          <Link href={CARDS} className="back-arrow" aria-label="Back to Your Cards">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </Link>
          <GlowSlab url={p.imageUrl} name={name} state={glow} />
        </div>

        <div className="card-page-body perp-body">
          <h1 className={`card-title perp-name title-${titleSize(name)}`} title={name}>
            {name}
          </h1>

          {words.big ? (
            <BigNumber label={words.big.label} value={words.big.text} tone={words.big.tone} />
          ) : (
            <BigNumber label={words.label} value="—" />
          )}
          <p className="bet-state" aria-live="polite">
            <strong>{words.label}.</strong> {bet.kind === "failed" ? bet.message : words.line}
          </p>

          {summary ? (
            <div className="perp-tags">
              <Pill tone={summary.isYes ? "profit" : "loss"}>{summary.label}</Pill>
              <span className="bet-title">{summary.title}</span>
            </div>
          ) : null}

          {summary ? (
            <div className="stat-row">
              <Tile
                label="Stake"
                value={formatUsdc(summary.amount)}
                info={
                  <ExplorerLink
                    signature={betSignature}
                    network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
                    what="bet"
                  />
                }
              />
              <Tile label="Entry price" value={cents(f.entryPriceUsd)} />
              <Tile label="Price now" value={cents(f.markPriceUsd)} />
              <Tile
                label="Pays if right"
                value={f.paysIfRightUsd === null ? "—" : formatUsdc(f.paysIfRightUsd)}
              />
            </div>
          ) : null}

          <div className="stat-row">
            {summary ? (
              <Tile
                label="Market closes"
                value={formatDeadline(summary.closeTime)}
                chip={summary.closeTime > p.now ? formatCountdown(summary.closeTime - p.now) : undefined}
              />
            ) : null}
            <Tile
              label="Repay by"
              value={formatDeadline(loan.deadline)}
              chip={formatCountdown(left)}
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
              label="Owed"
              wide
              value={formatUsdc(owed)}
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
                You owe {formatUsdc(owed)}. Repay it to keep the Card, or give the Card up and it is sold for
                what Collector Crypt offers. If neither happens, the Card becomes ours on {formatDay(oursAt)}.
              </p>
            </section>
          ) : null}
          {p.steps}
          {p.facts}
          {!p.isPlayer ? (
            <p className="muted">Connect the wallet that borrowed to repay or give up this Card.</p>
          ) : null}
          <PinnedBar className="action-bar">
            {p.error ? (
              <p className="error" role="alert">
                {p.error}
              </p>
            ) : null}
            {read.canClaim ? (
              <button
                type="button"
                className="btn primary"
                disabled={!p.isPlayer || p.busy !== undefined}
                onClick={p.onClaim}
              >
                {p.busy === "claim" ? "Claiming" : `Claim ${formatUsdc(f.paysIfRightUsd ?? 0n)}`}
              </button>
            ) : null}
            <button
              type="button"
              className={read.canClaim ? "btn secondary" : "btn primary"}
              disabled={!p.isPlayer || p.busy !== undefined}
              onClick={p.onReclaim}
            >
              {p.busy === "reclaim" ? <Pending>Repaying</Pending> : `Repay ${formatUsdc(owed)}`}
            </button>
            <button
              type="button"
              className={left <= 0n ? "btn secondary" : "btn-quiet"}
              disabled={!p.isPlayer || p.busy !== undefined}
              onClick={p.onGiveUp}
            >
              {p.busy === "settle" ? <Pending>Selling your Card</Pending> : "Give up the Card"}
            </button>
          </PinnedBar>
        </div>
      </div>
    </div>
  );
}
