import Link from "next/link";
import { formatDeadline } from "@/lib/borrow";
import { titleSize } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { formatCountdown } from "@/lib/live";
import type { OpenLoan } from "@/lib/loans";
import { MARKETS } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import { pnlText, positionWord } from "@/lib/position";
import { CARDS } from "@/lib/routes";
import type { Mark, SimulatedTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { GlowSlab } from "./GlowSlab";
import { Meter } from "./Meter";
import { PinnedBar } from "./PinnedBar";
import { PriceChart } from "./PriceChart";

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
  onReclaim: () => void;
  onGiveUp: () => void;
};

/** A Card on loan with a perp: slab with its glow, what is owed, the Deadline, the position, profit or loss, the chart. */
export function PerpLoan(p: Props) {
  const nameOf = useCardNames([{ card: p.loan.card, name: p.name }]);
  const name = nameOf(p.loan.card, p.name);
  const { loan, trade, mark } = p;
  const owed = loan.principal + loan.fee;
  const left = loan.deadline - p.now;
  const span = loan.deadline - loan.drawnAt;
  const elapsed = span > 0n ? Number(p.now - loan.drawnAt) / Number(span) : 1;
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

        <div className="card-page-body">
          <h1 className={`card-title title-${titleSize(name)}`} title={name}>
            {name}
          </h1>

          {trade ? (
            <div className="position-line ruled">
              <span className="coin" aria-hidden="true">
                {MARKETS[trade.market].glyph}
              </span>
              <svg
                className={`dir dir-${trade.side}`}
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d={trade.side === "long" ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"}
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <strong>{positionWord(trade.side, trade.leverage)}</strong>
              <span className="muted">{trade.market}</span>
            </div>
          ) : null}

          {pnl ? (
            <div className={`pnl-big pnl-${pnl.state}`}>
              <span className="line-label">{pnl.word}</span>
              <span className="pnl-amount">{pnl.amount}</span>
            </div>
          ) : (
            <p className="muted">Waiting for the order to fill.</p>
          )}

          <section className="fact-block">
            <p className="owed-line">
              Owed <strong>{formatUsdc(owed)}</strong> of <strong>{formatUsdc(loan.floor)}</strong> Buyback
              Price
            </p>
            <Meter fraction={Number(owed) / Math.max(Number(loan.floor), 1)} />
          </section>

          <section className="fact-block">
            <div className="line-row">
              <span className="line-label">Deadline</span>
              <span className="line-value">
                {formatDeadline(loan.deadline)}
                <span className="b-chip">{formatCountdown(left)}</span>
              </span>
            </div>
            <Meter fraction={elapsed} />
          </section>

          <div className="line-row ruled">
            <span className="line-label">Fee</span>
            <span className="line-value">{formatUsdc(loan.fee)}</span>
          </div>

          {mark ? (
            <div className="line-row ruled">
              <span className="line-label">Position</span>
              <span className="line-value">{formatUsdc(mark.value)}</span>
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

          <p className="deadline-note">
            At the Deadline the Card is sold for {formatUsdc(loan.floor)} and you receive what is left after{" "}
            {formatUsdc(owed)}.
          </p>
          {left <= 0n ? (
            <p className="muted">
              The Deadline passed. Anyone can sell this Card now; your share would wait here to collect.
            </p>
          ) : null}
          {NETWORK === "devnet" ? (
            <p className="muted">
              The sandbox uses a short Deadline so you can watch the automatic sale; on mainnet it is hours
              before the buyback window ends.
            </p>
          ) : null}
          {p.steps}
          {p.facts}
          {!p.isPlayer ? (
            <p className="muted">Connect the wallet that borrowed to reclaim or give up this Card.</p>
          ) : null}
        </div>
      </div>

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
          {p.busy === "reclaim" ? "Reclaiming" : `Reclaim for ${formatUsdc(owed)}`}
        </button>
        <button
          type="button"
          className="link-btn"
          disabled={!p.isPlayer || p.busy !== undefined}
          onClick={p.onGiveUp}
        >
          {p.busy === "settle" ? "Selling" : "Give up the Card"}
        </button>
      </PinnedBar>
    </div>
  );
}
