import { becomesOursAt, formatDay } from "@/lib/becomesOurs";
import { formatDeadline } from "@/lib/borrow";
import { titleSize } from "@/lib/cardName";
import type { OpenLoan } from "@/lib/loans";
import { formatOwed, formatUsdc } from "@/lib/money";
import { pnlText, positionWord } from "@/lib/position";
import type { Receipt } from "@/lib/receipts";
import type { Mark, SimulatedTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { BigNumber } from "./BigNumber";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { Countdown } from "./Countdown";
import { DeadlineInfo } from "./DeadlineInfo";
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
  position?: React.ReactNode;
  steps?: React.ReactNode;
  /** A real Phoenix trade: what became of it, and Close trade (ticket 69). */
  phoenix?: React.ReactNode;
  /** The facts about the Card (set, grade, cert, insured value), under the position. */
  facts?: React.ReactNode;
  /** The borrow's transaction, when this browser kept it. */
  receipt?: Receipt;
  onReclaim: () => void;
  /** A line under Repay (ticket 113: any token pays the rest). */
  repayNote?: React.ReactNode;
  onGiveUp: () => void;
};

/** A Card on loan with a perp: slab with its glow, what is owed, the Deadline, the position, profit or loss, the chart. */
export function PerpLoan(p: Props) {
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
        <CardStage>
          <CardZoom card={loan.card} url={p.imageUrl} name={name}>
            <GlowSlab card={loan.card} url={p.imageUrl} name={name} state={pnl?.state} />
          </CardZoom>
        </CardStage>

        <div className="card-page-body perp-body">
          <h1 className={`card-title perp-name title-${titleSize(name)}`} title={name}>
            {name}
          </h1>

          {p.position ??
            (mark && trade && pnl ? (
              <BigNumber
                label={pnl.word}
                value={pnl.amount}
                tone={pnl.state === "flat" ? "neutral" : pnl.state}
              />
            ) : (
              <p className="muted center">This Loan is open.</p>
            ))}

          {trade ? (
            <div className="perp-tags">
              <MarketLogo market={trade.market} size={28} />
              <Pill tone={trade.side === "long" ? "profit" : "loss"}>
                {positionWord(trade.side, trade.leverage)}
              </Pill>
              <span className="muted">{trade.market}</span>
            </div>
          ) : null}

          {mark && trade && trade.status === "closed" ? (
            <div className="stat-row">
              <Tile label="Entry" value={formatUsdc(trade.entryPrice ?? 0n)} />
              <Tile label="Closed at" value={formatUsdc(trade.exitPrice ?? 0n)} />
            </div>
          ) : mark && trade ? (
            <div className="stat-row">
              <Tile label="Size" value={formatUsdc(mark.value)} />
              <Tile label="Entry" value={formatUsdc(trade.entryPrice ?? 0n)} />
              <Tile label="Mark" value={formatUsdc(p.price ?? trade.entryPrice ?? 0n)} />
              <Tile
                label="Liquidation"
                value={mark.liquidationPrice === undefined ? "None" : formatUsdc(mark.liquidationPrice)}
              />
            </div>
          ) : null}

          {mark && trade && pnl && trade.status !== "closed" ? (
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
            <Tile
              label={p.isPlayer ? "You owe" : "Loan balance"}
              value={formatOwed(owed)}
              info={
                <ExplorerLink
                  signature={p.receipt?.signature}
                  network={p.receipt?.network ?? "devnet"}
                  what="borrow"
                />
              }
            />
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
          {p.phoenix}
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
            <Button
              variant="primary"
              disabled={!p.isPlayer || p.busy !== undefined}
              onClick={p.onReclaim}
              pending={p.busy === "reclaim"}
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
