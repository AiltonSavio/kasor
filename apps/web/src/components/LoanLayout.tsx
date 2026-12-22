import type { ReactNode } from "react";
import { becomesOursAt, formatDay } from "@/lib/becomesOurs";
import { formatDeadline } from "@/lib/borrow";
import { tileName, titleSize } from "@/lib/cardName";
import type { ExitKind, OpenScreen, VenueKey, VenueView } from "@/lib/loanModel";
import { formatOwed, formatUsdc } from "@/lib/money";
import { type PositionState, pnlText, positionState, positionWord } from "@/lib/position";
import type { Receipt } from "@/lib/receipts";
import { SIMULATED_TAG } from "@/lib/simulated";
import { useCardNames } from "@/lib/useCardNames";
import { useKeptPicture } from "@/lib/useKeptPicture";
import { BackToCards } from "./BackToCards";
import { BigNumber } from "./BigNumber";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { Countdown } from "./Countdown";
import { DeadlineInfo } from "./DeadlineInfo";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { LitLight } from "./LitLight";
import { MarketLogo } from "./MarketLogo";
import { PhoenixTradePanel } from "./PhoenixTradePanel";
import { Pill } from "./Pill";
import { PinnedBar } from "./PinnedBar";
import { PriceChart } from "./PriceChart";
import { Tile } from "./Tile";
import { AnyTokenLine } from "./TokenPaySheet";
import { TradeStatusLine } from "./TradeStatus";
import type { ExitBusy } from "./useLoanExits";

/** What the Loan screens can start. The Exits hook provides it; a fixture passes one that does nothing. */
export type LoanActions = {
  busy?: ExitBusy;
  /** An Exit is running or waiting: the Venue's own moves wait too. */
  locked: boolean;
  repay(): void;
  openSale(): void;
  closeTrade(): void;
};

type View<K extends VenueKey> = Extract<VenueView, { key: K }>;

export function PhoenixPanel({
  venue,
  owed,
  actions,
}: {
  venue: View<"phoenix">;
  owed?: bigint;
  actions: LoanActions;
}) {
  return (
    <PhoenixTradePanel
      trade={venue.trade}
      owed={owed}
      balance={venue.balance}
      canAct={venue.owns}
      busy={actions.locked}
      onAct={actions.closeTrade}
    />
  );
}

/** What a Venue puts in the one Loan layout. */
type VenueParts = {
  /** The Card's glow: the Position's profit or loss. */
  glow?: PositionState;
  /** Above the Loan's tiles: the Position's headline, figures and chart. */
  head: ReactNode;
  tiles: { arrangement: "position"; venue: View<"practice"> | View<"phoenix"> } | { arrangement: "trade" };
  /** Below the overdue section: the Venue's own controls. */
  panel?: ReactNode;
};

type VenueInput<K extends VenueKey> = { venue: View<K>; screen: OpenScreen; actions: LoanActions };

const OPEN_TEXT = <p className="muted center">This Loan is open.</p>;

function TradeHead({ venue }: { venue: View<"practice" | "phoenix"> }) {
  const { trade, mark, price } = venue;
  const pnl = mark ? pnlText(mark.pnl) : undefined;
  return (
    <>
      {mark && pnl ? (
        <BigNumber label={pnl.word} value={pnl.amount} tone={pnl.state === "flat" ? "neutral" : pnl.state} />
      ) : (
        OPEN_TEXT
      )}
      <div className="perp-tags">
        <MarketLogo market={trade.market} size={28} />
        <strong>{trade.market}</strong>
        <Pill tone={trade.side === "long" ? "profit" : "loss"}>
          {positionWord(trade.side, trade.leverage)}
        </Pill>
      </div>
      {mark && trade.status === "closed" ? (
        <div className="stat-row">
          <Tile label="Entry" value={formatUsdc(trade.entryPrice ?? 0n)} />
          <Tile label="Closed at" value={formatUsdc(trade.exitPrice ?? 0n)} />
        </div>
      ) : mark ? (
        <div className="stat-row">
          <Tile label="Size" value={formatUsdc(mark.value)} />
          <Tile label="Entry" value={formatUsdc(trade.entryPrice ?? 0n)} />
          <Tile label="Mark" value={formatUsdc(price ?? trade.entryPrice ?? 0n)} />
          <Tile
            label="Liquidation"
            value={mark.liquidationPrice === undefined ? "None" : formatUsdc(mark.liquidationPrice)}
          />
        </div>
      ) : null}
      {mark && pnl && trade.status !== "closed" ? (
        <PriceChart
          points={venue.points}
          entry={trade.entryPrice ?? 0n}
          mark={price ?? trade.entryPrice ?? 0n}
          liquidation={mark.liquidationPrice}
          state={pnl.state}
          side={trade.side}
          market={trade.market}
        />
      ) : null}
    </>
  );
}

function tradeParts({ venue }: { venue: View<"practice"> | View<"phoenix"> }): VenueParts {
  return {
    glow: venue.mark ? positionState(venue.mark.pnl) : undefined,
    head: <TradeHead venue={venue} />,
    tiles: { arrangement: "position", venue },
  };
}

/** Each Venue's part of the open Loan screen. A Venue missing here fails the type check. */
const VENUE_PARTS: { [K in VenueKey]: (input: VenueInput<K>) => VenueParts } = {
  none: () => ({ head: OPEN_TEXT, tiles: { arrangement: "trade" } }),
  practice: tradeParts,
  phoenix: (input) => ({
    ...tradeParts(input),
    panel: <PhoenixPanel venue={input.venue} owed={input.screen.owed} actions={input.actions} />,
  }),
};

const venueParts = (input: VenueInput<VenueKey>): VenueParts =>
  (VENUE_PARTS[input.venue.key] as (i: VenueInput<VenueKey>) => VenueParts)(input);

/**
 * The open Loan screen, one layout for every Venue: the Card, the Venue's Position, the debt and the
 * Deadline, the trade's status, the overdue section and the Exits bar. `facts` is the live screen's extra.
 */
export function OpenLoan({
  screen,
  actions,
  receipt,
  facts,
}: {
  screen: OpenScreen;
  actions: LoanActions;
  receipt?: Receipt;
  facts?: ReactNode;
}) {
  const { loan, owed } = screen;
  const nameOf = useCardNames([{ card: loan.card, name: screen.card.name }]);
  const name = nameOf(loan.card, screen.card.name);
  const { name: title, grade } = tileName(name);
  const imageUrl = screen.card.imageUrl;
  const picture = useKeptPicture(loan.card) ?? imageUrl;
  const isPlayer = screen.viewer === "player";
  const oursAt = becomesOursAt(loan.windowEnd, loan.drawnAt);
  const parts = venueParts({ venue: screen.venue, screen, actions });

  const offer = (exit: ExitKind) => screen.exits.find((o) => o.exit === exit);
  const shut = (exit: ExitKind) => !offer(exit)?.open || actions.busy !== undefined;

  const owedTile = (
    <Tile
      label={isPlayer ? "You owe" : "Loan balance"}
      value={formatOwed(owed)}
      info={
        <ExplorerLink signature={receipt?.signature} network={receipt?.network ?? "devnet"} what="borrow" />
      }
    />
  );
  const deadlineTile = (
    <Tile
      label="Repay by"
      value={formatDeadline(loan.deadline)}
      below={
        <Countdown kind="loan" endsAt={Number(loan.deadline)} startsAt={Number(loan.drawnAt)} size="tile" />
      }
      info={
        <DeadlineInfo floor={loan.floor} owed={owed} oursOn={formatDay(oursAt)} overdue={screen.overdue} />
      }
    />
  );

  const ExitBar = parts.tiles.arrangement === "position" ? "div" : PinnedBar;
  const exits = (
    <ExitBar className="action-bar">
      <Button
        variant="primary"
        disabled={shut("repay")}
        onClick={actions.repay}
        pending={actions.busy === "reclaim"}
      >
        {actions.busy === "reclaim" ? "Repaying" : `Repay (${formatOwed(owed)})`}
      </Button>
      {screen.repay.plan === "token" && screen.repay.held !== undefined && isPlayer ? (
        <AnyTokenLine held={screen.repay.held} />
      ) : null}
      <Button
        variant="destructive"
        disabled={shut("giveup")}
        onClick={actions.openSale}
        pending={actions.busy === "settle"}
      >
        {actions.busy === "settle" ? "Selling your Card" : "Sell Card to repay"}
      </Button>
    </ExitBar>
  );
  const overdue = screen.overdue ? (
    <section className="overdue" aria-labelledby="overdue-title">
      <h2 id="overdue-title" className="overdue-title">
        The automatic sale has not gone through
      </h2>
      <p className="overdue-text">
        You owe {formatOwed(owed)}. Repay to keep the Card, or sell it for what the vault offers. If neither
        happens, the Card becomes ours on {formatDay(oursAt)}.
      </p>
    </section>
  ) : null;
  const loanFactsAndWalletNotice = (
    <>
      {facts}
      {!isPlayer ? (
        <p className="muted">Connect the wallet that borrowed to repay or sell this Card.</p>
      ) : null}
    </>
  );
  const slab = (
    <CardZoom inspect card={loan.card} url={imageUrl} name={name}>
      <GlowSlab card={loan.card} url={imageUrl} name={name} state={parts.glow} />
    </CardZoom>
  );
  const debt = (
    <div className="stat-row">
      {owedTile}
      {deadlineTile}
    </div>
  );
  if (parts.tiles.arrangement === "position") {
    const trade = parts.tiles.venue;
    const phoenix = trade.key === "phoenix";
    return (
      <main className="trade-inspection">
        <section className="loan-summary" aria-labelledby="loan-heading">
          <header>
            <BackToCards />
            <h1 id="loan-heading">{phoenix ? "Card Loan" : "Outstanding Loan"}</h1>
            {!phoenix && <span className="sim-tag">{SIMULATED_TAG}</span>}
          </header>
          <div className="lit loan-collateral">
            <LitLight art={picture} />
            {slab}
            <div className="loan-terms">
              <p className="trade-card-name" title={name}>
                {title}
                {grade ? <span className="lit-grade">{grade}</span> : null}
              </p>
              {debt}
            </div>
          </div>
          {overdue}
          {exits}
        </section>
        <section className="lit trade-summary" data-state={parts.glow} aria-labelledby="position-heading">
          <LitLight />
          <header>
            <h2 id="position-heading">{phoenix ? "Phoenix Position" : "Practice Position"}</h2>
            <TradeStatusLine trade={trade.trade} />
          </header>
          <div className="trade-figures">{parts.head}</div>
          {parts.panel}
        </section>
        {loanFactsAndWalletNotice}
      </main>
    );
  }

  return (
    <div className="card-page">
      <div className="card-page-grid">
        <CardStage>{slab}</CardStage>

        <div className="card-page-body perp-body">
          <h1 className={`card-title perp-name title-${titleSize(name)}`} title={name}>
            {name}
          </h1>

          {parts.head}

          {debt}
          {overdue}
          {parts.panel}
          {loanFactsAndWalletNotice}
          {exits}
        </div>
      </div>
    </div>
  );
}
