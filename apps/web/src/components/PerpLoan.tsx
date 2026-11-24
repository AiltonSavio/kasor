import Link from "next/link";
import { useState } from "react";
import { becomesOursAt, formatDay } from "@/lib/becomesOurs";
import { formatDeadline } from "@/lib/borrow";
import { titleSize } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { giveUpSentence } from "@/lib/giveUp";
import { formatCountdown } from "@/lib/live";
import type { OpenLoan } from "@/lib/loans";
import { formatUsdc } from "@/lib/money";
import { pnlText, positionWord } from "@/lib/position";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import type { Mark, SimulatedTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { BigNumber } from "./BigNumber";
import { Dialog } from "./Dialog";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { MarketLogo } from "./MarketLogo";
import { Pill } from "./Pill";
import { PinnedBar } from "./PinnedBar";
import { PriceChart } from "./PriceChart";
import { Tile } from "./Tile";

type Props = {
  name: string;
  imageUrl?: string;
  loan: OpenLoan;
  trade?: SimulatedTrade;
  mark?: Mark;
  /** The market's live price, in USD micro-units. */
  price?: bigint;
  now: bigint;
  points: { time: number; price: bigint }[];
  isPlayer: boolean;
  busy?: string;
  error?: string;
  steps?: React.ReactNode;
  /** The facts about the Card (set, grade, cert, insured value), under the position. */
  facts?: React.ReactNode;
  /** The borrow's transaction, when this browser kept it. */
  receipt?: Receipt;
  onReclaim: () => void;
  onGiveUp: () => void;
};

/** A Card on loan with a perp: slab with its glow, what is owed, the Deadline, the position, profit or loss, the chart. */
export function PerpLoan(p: Props) {
  // Giving up sells the Card at once and cannot be undone: one tap asks, a second confirms.
  const [confirming, setConfirming] = useState(false);
  const nameOf = useCardNames([{ card: p.loan.card, name: p.name }]);
  const name = nameOf(p.loan.card, p.name);
  const { loan, trade, mark } = p;
  const owed = loan.principal + loan.fee;
  const left = loan.deadline - p.now;
  const oursAt = becomesOursAt(loan.windowEnd, loan.drawnAt);
  const pnl = mark ? pnlText(mark.pnl) : undefined;

  return (
    <div className="card-page">
      <div className="card-page-grid">
        <div className="card-page-slab">
          <Link href={CARDS} className="back-arrow" aria-label="Back to Your Cards">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </Link>
          <GlowSlab url={p.imageUrl} name={name} state={pnl?.state} />
        </div>

        <div className="card-page-body perp-body">
          <h1 className={`card-title perp-name title-${titleSize(name)}`} title={name}>
            {name}
          </h1>

          {mark && trade && pnl ? (
            <BigNumber
              label={pnl.word}
              value={pnl.amount}
              tone={pnl.state === "flat" ? "neutral" : pnl.state}
            />
          ) : (
            <p className="muted center">Your borrowed money is in your wallet.</p>
          )}

          {trade ? (
            <div className="perp-tags">
              <MarketLogo market={trade.market} size={28} />
              <Pill tone={trade.side === "long" ? "profit" : "loss"}>
                {positionWord(trade.side, trade.leverage)}
              </Pill>
              <span className="muted">{trade.market}</span>
            </div>
          ) : null}

          {mark && trade ? (
            <div className="stat-row">
              <Tile label="Size" value={formatUsdc(mark.value)} />
              <Tile label="Entry" value={formatUsdc(trade.entryPrice ?? 0n)} />
              <Tile label="Mark" value={formatUsdc(p.price ?? trade.entryPrice ?? 0n)} />
              <Tile label="Liquidation" value={formatUsdc(mark.liquidationPrice)} />
            </div>
          ) : null}

          {mark && trade && pnl ? (
            <PriceChart
              points={p.points}
              entry={trade.entryPrice ?? 0n}
              mark={p.price ?? trade.entryPrice ?? 0n}
              liquidation={mark.liquidationPrice}
              state={pnl.state}
              side={trade.side}
              market={trade.market}
            />
          ) : null}

          <div className="stat-row">
            <Tile label="Owed" value={formatUsdc(owed)} />
            <Tile label="Repay by" value={formatDeadline(loan.deadline)} chip={formatCountdown(left)} />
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
          ) : (
            <p className="deadline-note">
              At the Deadline the Card is sold back to Collector Crypt for {formatUsdc(loan.floor)} and you
              receive what is left after {formatUsdc(owed)}. If Collector Crypt does not buy it and you do not
              repay, the Card becomes ours on {formatDay(oursAt)}.
            </p>
          )}
          <ExplorerLink
            signature={p.receipt?.signature}
            network={p.receipt?.network ?? "devnet"}
            what="borrow"
          />
          {NETWORK === "devnet" ? (
            <p className="muted">
              The sandbox uses a short Deadline so you can watch the automatic sale; on mainnet it is hours
              before the buyback window ends.
            </p>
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
            <button
              type="button"
              className="btn primary"
              disabled={!p.isPlayer || p.busy !== undefined}
              onClick={p.onReclaim}
            >
              {p.busy === "reclaim" ? "Repaying" : `Repay ${formatUsdc(owed)}`}
            </button>
            <button
              type="button"
              className={left <= 0n ? "btn secondary" : "btn-quiet"}
              disabled={!p.isPlayer || p.busy !== undefined}
              onClick={() => setConfirming(true)}
            >
              {p.busy === "settle" ? "Selling your Card" : "Give up the Card"}
            </button>
          </PinnedBar>
        </div>
      </div>
      <Dialog open={confirming} title="Give up the Card?" onClose={() => setConfirming(false)}>
        <div className="giveup-confirm">
          <p className="giveup-text">{giveUpSentence(loan.floor, owed)}</p>
          <div className="giveup-actions">
            <button type="button" className="btn secondary" onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setConfirming(false);
                p.onGiveUp();
              }}
            >
              Give up the Card
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
