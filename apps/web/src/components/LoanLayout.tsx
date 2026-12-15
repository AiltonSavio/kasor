import type { ReactNode } from "react";
import { becomesOursAt, formatDay } from "@/lib/becomesOurs";
import { formatDeadline } from "@/lib/borrow";
import { titleSize } from "@/lib/cardName";
import type { ExitKind, OpenScreen, VenueKey, VenueView } from "@/lib/loanModel";
import { PLACING_READ } from "@/lib/loanModel";
import { formatOwed, formatUsdc } from "@/lib/money";
import { type PositionState, pnlText, positionState, positionWord } from "@/lib/position";
import { betSummary } from "@/lib/predict/store";
import { claimLabel } from "@/lib/predict/words";
import type { Receipt } from "@/lib/receipts";
import { SIMULATED_TAG } from "@/lib/simulated";
import { useCardNames } from "@/lib/useCardNames";
import { BackToCards } from "./BackToCards";
import { BetPanel, isSimulated, MarketClosesTile } from "./BetPanel";
import { BigNumber } from "./BigNumber";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { Countdown } from "./Countdown";
import { DeadlineInfo } from "./DeadlineInfo";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { MarketLogo } from "./MarketLogo";
import { PhoenixTradePanel } from "./PhoenixTradePanel";
import { Pill } from "./Pill";
import { PinnedBar } from "./PinnedBar";
import { PmPosition } from "./PmPosition";
import { PmResult } from "./PmResult";
import { PmWalletPositions } from "./PmWalletPositions";
import { PriceChart } from "./PriceChart";
import { Tile } from "./Tile";
import { AnyTokenLine } from "./TokenPaySheet";
import { TradeStatusLine } from "./TradeStatus";
import { Treasury } from "./Treasury";
import type { ExitBusy } from "./useLoanExits";

/** What the Loan screens can start. The Exits hook provides it; a fixture passes one that does nothing. */
export type LoanActions = {
  busy?: ExitBusy;
  /** An Exit is running or waiting: the Venue's own moves wait too. */
  locked: boolean;
  repay(): void;
  openSale(): void;
  claimWinnings(): void;
  takeWinnings(winnings: bigint): void;
  closeTrade(): void;
  /** The Position was claimed from its own panel: read it again. */
  claimed(): void;
};

type View<K extends VenueKey> = Extract<VenueView, { key: K }>;

/** A prediction-market Position's panel: on the open Loan, or on its receipt once the Loan ended. */
export function PmPanel({
  venue,
  actions,
  open,
}: {
  venue: View<"pm">;
  actions: LoanActions;
  open: boolean;
}) {
  return (
    <PmPosition
      position={venue.position}
      loan={venue.ref}
      given={{ read: venue.read, claimed: actions.claimed }}
      payoutHere={!open}
    />
  );
}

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
  /** Trades put the debt first; a bet leads with its own tile and puts the debt last, wide. */
  tiles:
    | { arrangement: "position"; venue: View<"practice"> | View<"phoenix"> }
    | { arrangement: "trade" }
    | { arrangement: "bet"; lead?: ReactNode };
  /** Below the overdue section: the Venue's own controls. */
  panel?: ReactNode;
  /** The words of a Claim winnings button, when the Venue offers one. */
  claimWords?: (amount: string) => string;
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

function pmHead({ venue, screen, actions }: VenueInput<"pm">): ReactNode {
  if (venue.checking)
    return (
      <section className="pm-result" aria-labelledby="pm-checking-title" aria-live="polite">
        <h2 id="pm-checking-title" className="pm-result-title">
          Checking your bet
        </h2>
        <p className="pm-result-text">
          We are reading from Solana whether your bet went through. Nothing can be done with it until we know.
        </p>
      </section>
    );
  const read = venue.read;
  const winnings = screen.exits.some((o) => o.exit === "repay-with-winnings");
  return (
    <>
      {read && (venue.position.signature || winnings) ? (
        <PmResult
          side={venue.position.side}
          winner={read.winner}
          winnings={BigInt(read.amount)}
          owed={screen.owed}
          isPlayer={screen.viewer === "player"}
          busy={actions.locked}
          onTake={() => actions.takeWinnings(BigInt(read.amount))}
          onSell={actions.openSale}
        />
      ) : null}
      <PmPanel venue={venue} actions={actions} open />
    </>
  );
}

/** Each Venue's part of the open Loan screen. A Venue missing here fails the type check. */
const VENUE_PARTS: { [K in VenueKey]: (input: VenueInput<K>) => VenueParts } = {
  practice: tradeParts,
  phoenix: (input) => ({
    ...tradeParts(input),
    panel: <PhoenixPanel venue={input.venue} owed={input.screen.owed} actions={input.actions} />,
  }),
  pm: (input) => ({ head: pmHead(input), tiles: { arrangement: "trade" } }),
  predict: ({ venue, screen }) => {
    const read = venue.read ?? PLACING_READ;
    const pnl = read.figures.pnlUsd;
    return {
      glow: pnl === null ? undefined : positionState(pnl),
      head: <BetPanel bet={venue.bet} read={read} now={screen.now} loanOpen />,
      tiles: {
        arrangement: "bet",
        lead:
          venue.bet.kind === "failed" ? undefined : (
            <MarketClosesTile closeTime={betSummary(venue.bet).closeTime} now={screen.now} />
          ),
      },
      claimWords: (amount) => claimLabel(amount, isSimulated(venue.bet)),
    };
  },
  none: ({ venue }) => ({
    head: venue.walletPositionsOf ? (
      <section aria-label="Wallet positions">
        <p>This browser has no trade receipt for this Loan. Any positions below belong to your wallet.</p>
        <PmWalletPositions owner={venue.walletPositionsOf} payoutHere={false} />
      </section>
    ) : (
      OPEN_TEXT
    ),
    tiles: { arrangement: "trade" },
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
  const imageUrl = screen.card.imageUrl;
  const isPlayer = screen.viewer === "player";
  const oursAt = becomesOursAt(loan.windowEnd, loan.drawnAt);
  const parts = venueParts({ venue: screen.venue, screen, actions });

  const offer = (exit: ExitKind) => screen.exits.find((o) => o.exit === exit);
  const shut = (exit: ExitKind) => !offer(exit)?.open || actions.busy !== undefined;
  const claim = offer("claim-winnings");
  const claimWords = claim && parts.claimWords?.(formatUsdc(claim.amount));

  const owedTile = (wide: boolean) => (
    <Tile
      label={isPlayer ? "You owe" : "Loan balance"}
      wide={wide}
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
      {claimWords ? (
        <Button
          variant="primary"
          disabled={shut("claim-winnings")}
          onClick={actions.claimWinnings}
          pending={actions.busy === "claim"}
        >
          {actions.busy === "claim" ? "Claiming" : claimWords}
        </Button>
      ) : null}
      <Button
        variant={claimWords ? "secondary" : "primary"}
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
      {parts.tiles.arrangement !== "bet" ? (
        <>
          {owedTile(false)}
          {deadlineTile}
        </>
      ) : (
        <>
          {parts.tiles.lead}
          {deadlineTile}
          {owedTile(true)}
        </>
      )}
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
          <div className="loan-collateral">
            <Treasury>{slab}</Treasury>
            <div className="loan-terms">
              <p className="trade-card-name">{name}</p>
              {debt}
            </div>
          </div>
          {overdue}
          {exits}
        </section>
        <section className="trade-summary" aria-labelledby="position-heading">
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
