"use client";

import { useState } from "react";
import { NETWORK } from "@/lib/config";
import {
  type ClosedScreen,
  type ExitIntent,
  type LoanScreen,
  type OpenScreen,
  PLACING_READ,
  type VenueKey,
  type VenueView,
} from "@/lib/loanModel";
import { formatOwed, formatUsdc } from "@/lib/money";
import type { Receipt } from "@/lib/receipts";
import { useScrollTopOnChange } from "@/lib/scrollTop";
import { closedFacts, venueOf as shareVenueOf } from "@/lib/shareCard";
import { SIMULATED_TAG } from "@/lib/simulated";
import type { SimulatedTrade } from "@/lib/trade";
import { tradeStepLabels } from "@/lib/tradeSteps";
import { useCardNames } from "@/lib/useCardNames";
import { ActionWait } from "./ActionWait";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { CardData } from "./CardData";
import { CardImage } from "./CardImage";
import { ClosedLoan } from "./ClosedLoan";
import { PerpLoan } from "./PerpLoan";
import { PhoenixTradePanel } from "./PhoenixTradePanel";
import { PmPosition } from "./PmPosition";
import { PmResult } from "./PmResult";
import { PmWalletPositions } from "./PmWalletPositions";
import { PredictionLoan } from "./PredictionLoan";
import { ClosedReceipt, DoneButton, type ReceiptTail, receiptTail } from "./Receipt";
import { SaleConfirm } from "./SaleConfirm";
import { ShareCardButton } from "./ShareCardButton";
import { CardScreenSkeleton } from "./Skeletons";
import { SoldView } from "./SoldView";
import { Stage } from "./Stage";
import { AnyTokenLine } from "./TokenPaySheet";
import { useLoanExits } from "./useLoanExits";
import { useOpenLoan } from "./useOpenLoan";
import { useLoanReceipt } from "./useReceipt";
import { useWallet } from "./WalletContext";

type Exits = ReturnType<typeof useLoanExits>;
type Pm = Extract<VenueView, { key: "pm" }>;

function TradeSteps({ trade, practice }: { trade: SimulatedTrade; practice: boolean }) {
  return (
    <div className="steps-trade">
      <p className="receipt-block-head">
        Your trade {practice ? <span className="sim-tag">{SIMULATED_TAG}</span> : "on Phoenix"}
      </p>
      <ol aria-label="Order status">
        {tradeStepLabels(trade).map((step) => (
          <li
            key={step.key}
            className={step.done ? "done" : ""}
            aria-current={step.current ? "step" : undefined}
          >
            {step.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

const tradeOf = (venue: VenueView) =>
  venue.key === "practice" || venue.key === "phoenix" ? venue.trade : undefined;

/** The receipt's tail and the shared card's Venue for a Loan that ended. */
function endedVenue(venue: VenueView, pmPanel: (pm: Pm) => React.ReactNode, ofThisLoan = true) {
  const devnet = NETWORK === "devnet";
  if (venue.key === "pm")
    return { tail: venue.checking ? undefined : { section: pmPanel(venue) }, share: undefined };
  if (!ofThisLoan) return { tail: undefined, share: undefined };
  const shown =
    venue.key === "predict"
      ? { bet: venue.bet, read: venue.read }
      : { trade: tradeOf(venue), bet: undefined, read: undefined };
  return {
    tail: receiptTail(shown) as ReceiptTail | undefined,
    share: shareVenueOf({ ...shown, devnet }),
  };
}

function scrollKey(screen: LoanScreen): string | undefined {
  switch (screen.kind) {
    case "unread":
    case "loading":
      return undefined;
    case "sold-here":
      return "sold:closed";
    case "returned-here":
      return "returned:closed";
    case "closed":
      return ":closed";
    default:
      return ":open";
  }
}

function thenFromUrl(): ExitIntent | undefined {
  if (typeof window === "undefined") return undefined;
  const then = new URLSearchParams(window.location.search).get("then");
  return then === "repay" || then === "giveup" ? then : undefined;
}

export function LoanView({ card, opened }: { card: string; opened?: { then?: ExitIntent } }) {
  const { wallet } = useWallet();
  const [intent] = useState(() => opened?.then ?? thenFromUrl());
  const { screen, model, ports } = useOpenLoan(card, {
    viewer: wallet?.address,
    catchUp: opened !== undefined,
    intent,
  });
  const exits = useLoanExits(model, screen, ports);
  const shownCard = "card" in screen ? screen.card : undefined;
  const nameOf = useCardNames(shownCard ? [{ card, name: shownCard.name }] : []);
  const pmOpen = screen.kind === "open" && screen.venue.key === "pm" ? screen.venue : undefined;
  const borrowReceipt = useLoanReceipt(
    screen.kind === "open" ? screen.ref : undefined,
    "borrow",
    pmOpen?.position.signature,
  );
  useScrollTopOnChange(scrollKey(screen));

  if (screen.kind === "unread")
    return (
      <LoanUnread
        canAct={screen.canAct}
        pending={screen.pending}
        onRetry={() => exits.readThen()}
        onRepay={() => exits.readThen("repay")}
        onGiveUp={() => exits.readThen("giveup")}
      />
    );
  if (screen.kind === "loading") return <CardScreenSkeleton label="Opening your Card" />;

  const info = screen.card;
  const pmPanel = (pm: Pm, loanOpen = false) => (
    <PmPosition
      position={pm.position}
      loan={pm.ref}
      given={{
        read: pm.read,
        claimed: () => {
          void model.readNow("stored");
          void model.readNow("venue:read");
        },
      }}
      payoutHere={!loanOpen}
    />
  );
  const actionLayer = (
    <ActionWait action={exits.action} card={{ address: card, imageUrl: info.imageUrl, name: info.name }} />
  );
  const devnet = NETWORK === "devnet";

  if (screen.kind === "sold-here" || screen.kind === "returned-here") {
    const { tail, share } = endedVenue(screen.venue, pmPanel);
    if (screen.kind === "sold-here")
      return (
        <SoldView
          card={card}
          name={info.name}
          imageUrl={info.imageUrl}
          price={screen.price}
          received={screen.received}
          receipt={screen.signature ? { signature: screen.signature, network: NETWORK } : undefined}
          tail={tail}
          how="You gave up the Card"
          done="/"
          share={
            <ShareCardButton
              card={card}
              imageUrl={info.imageUrl}
              facts={closedFacts({
                cardName: info.name,
                principal: tradeOf(screen.venue)?.collateral,
                end: { kind: "sold", price: screen.price, received: screen.received },
                venue: share,
                devnet,
              })}
            />
          }
        />
      );
    return (
      <ClosedReceipt
        card={card}
        name={info.name}
        imageUrl={info.imageUrl}
        title="Card returned"
        rows={[
          { label: "You repaid", value: formatOwed(screen.repaid) },
          { label: "Borrow fee", value: formatOwed(screen.fee) },
        ]}
        signature={screen.signature}
        network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
        what="repayment"
        tail={tail}
        actions={
          <>
            <DoneButton href="/" />
            <ShareCardButton
              card={card}
              imageUrl={info.imageUrl}
              facts={closedFacts({
                cardName: info.name,
                principal: screen.repaid - screen.fee,
                end: { kind: "repaid", repaid: screen.repaid },
                venue: share,
                devnet,
              })}
            />
          </>
        }
      />
    );
  }

  if (screen.kind === "closed")
    return <Closed card={card} screen={screen} exits={exits} actionLayer={actionLayer} pmPanel={pmPanel} />;

  if (screen.kind === "deposited")
    return (
      <main className="screen">
        <Stage back badge={<Badge label="Buyback Price" amount={formatUsdc(screen.floor)} />}>
          <CardImage card={card} url={info.imageUrl} name={info.name} />
        </Stage>
        <div className="below center">
          <h1 className="title">Card deposited</h1>
          <p className="subtitle">
            {nameOf(card, info.name)}. Nothing is owed. Go home to continue or take it back.
          </p>
        </div>
        <div className="actions">
          <Button variant="primary" href="/">
            Home
          </Button>
        </div>
      </main>
    );

  const isPlayer = screen.viewer === "player";
  const open: OpenParts = {
    card,
    screen,
    exits,
    pmPanel,
    receipt: borrowReceipt,
    repayNote:
      screen.repay.plan === "token" && screen.repay.held !== undefined && isPlayer ? (
        <AnyTokenLine held={screen.repay.held} />
      ) : undefined,
  };
  const Layout = OPEN_LAYOUTS[screen.venue.key] as (p: OpenParts) => React.ReactNode;
  return (
    <>
      <Layout {...open} />
      {actionLayer}
      {exits.tokenPay.sheet}
      <SaleConfirm
        ask={exits.action.wait ? undefined : exits.sale}
        selling={exits.busy === "settle"}
        onConfirm={exits.confirmSale}
        onBack={exits.closeSale}
      />
    </>
  );
}

const locked = (exits: Exits) => exits.busy !== undefined || !!exits.action.wait;

function PhoenixPanel({
  venue,
  owed,
  exits,
}: {
  venue: Extract<VenueView, { key: "phoenix" }>;
  owed?: bigint;
  exits: Exits;
}) {
  return (
    <PhoenixTradePanel
      trade={venue.trade}
      owed={owed}
      balance={venue.balance}
      canAct={venue.owns}
      busy={locked(exits)}
      onAct={exits.closeTrade}
    />
  );
}

type OpenParts<K extends VenueKey = VenueKey> = {
  card: string;
  screen: OpenScreen & { venue: Extract<VenueView, { key: K }> };
  exits: Exits;
  pmPanel: (pm: Pm, loanOpen?: boolean) => React.ReactNode;
  receipt?: Receipt;
  repayNote?: React.ReactNode;
};

/** The perps layout, with what each Venue puts in it. */
function PerpLayout({
  card,
  screen,
  exits,
  receipt,
  repayNote,
  position,
  trade,
}: OpenParts & { position?: React.ReactNode; trade?: Extract<VenueView, { key: "practice" | "phoenix" }> }) {
  return (
    <PerpLoan
      name={screen.card.name}
      imageUrl={screen.card.imageUrl}
      loan={screen.loan}
      trade={trade?.trade}
      receipt={receipt}
      position={position}
      mark={trade?.mark}
      price={trade?.price}
      now={screen.now}
      points={trade?.points ?? []}
      isPlayer={screen.viewer === "player"}
      busy={exits.busy}
      steps={trade ? <TradeSteps trade={trade.trade} practice={trade.key === "practice"} /> : undefined}
      phoenix={
        trade?.key === "phoenix" ? <PhoenixPanel venue={trade} owed={screen.owed} exits={exits} /> : undefined
      }
      facts={<CardData card={card} />}
      onReclaim={exits.repay}
      repayNote={repayNote}
      onGiveUp={exits.openSale}
    />
  );
}

function PmOpen(p: OpenParts<"pm">) {
  const { screen, exits } = p;
  const venue = screen.venue;
  if (venue.checking)
    return (
      <PerpLayout
        {...p}
        position={
          <section className="pm-result" aria-labelledby="pm-checking-title" aria-live="polite">
            <h2 id="pm-checking-title" className="pm-result-title">
              Checking your bet
            </h2>
            <p className="pm-result-text">
              We are reading from Solana whether your bet went through. Nothing can be done with it until we
              know.
            </p>
          </section>
        }
      />
    );
  const read = venue.read;
  const winnings = screen.exits.some((o) => o.exit === "repay-with-winnings");
  return (
    <PerpLayout
      {...p}
      position={
        <>
          {read && (venue.position.signature || winnings) ? (
            <PmResult
              side={venue.position.side}
              winner={read.winner}
              winnings={BigInt(read.amount)}
              owed={screen.owed}
              isPlayer={screen.viewer === "player"}
              busy={locked(exits)}
              onTake={() => exits.takeWinnings(BigInt(read.amount))}
              onSell={exits.openSale}
            />
          ) : null}
          {p.pmPanel(venue, true)}
        </>
      }
    />
  );
}

/** Each Venue's open Loan screen. A Venue missing here fails the type check. */
const OPEN_LAYOUTS: { [K in VenueKey]: (p: OpenParts<K>) => React.ReactNode } = {
  pm: PmOpen,
  phoenix: (p) => <PerpLayout {...p} trade={p.screen.venue} />,
  practice: (p) => <PerpLayout {...p} trade={p.screen.venue} />,
  predict: ({ card, screen, exits, receipt, repayNote }) => (
    <PredictionLoan
      name={screen.card.name}
      imageUrl={screen.card.imageUrl}
      loan={screen.loan}
      bet={screen.venue.bet}
      read={screen.venue.read ?? PLACING_READ}
      receipt={receipt}
      now={screen.now}
      isPlayer={screen.viewer === "player"}
      busy={exits.busy}
      facts={<CardData card={card} />}
      onClaim={exits.claimWinnings}
      onReclaim={exits.repay}
      repayNote={repayNote}
      onGiveUp={exits.openSale}
    />
  ),
  none: (p) => (
    <PerpLayout
      {...p}
      position={
        p.screen.venue.walletPositionsOf ? (
          <section aria-label="Wallet positions">
            <p>This browser has no trade receipt for this Loan. Any positions below belong to your wallet.</p>
            <PmWalletPositions owner={p.screen.venue.walletPositionsOf} payoutHere={false} />
          </section>
        ) : undefined
      }
    />
  ),
};

function Closed({
  card,
  screen,
  exits,
  actionLayer,
  pmPanel,
}: {
  card: string;
  screen: ClosedScreen;
  exits: Exits;
  actionLayer: React.ReactNode;
  pmPanel: (pm: Pm) => React.ReactNode;
}) {
  const { tail, share } = endedVenue(screen.venue, pmPanel, screen.ofThisLoan);
  return (
    <>
      {actionLayer}
      <ClosedLoan
        card={card}
        name={screen.card.name}
        imageUrl={screen.card.imageUrl}
        mine={screen.mine}
        principal={screen.principal}
        hadTrade={screen.hadPosition}
        exit={screen.exit}
        exitRead={screen.exitRead}
        steps={tail}
        venue={share}
        claimable={screen.claim}
        claimLeft={screen.claimLeft}
        collected={screen.collected?.amount}
        collectSignature={screen.collected?.signature}
        busy={locked(exits)}
        onCollect={exits.collect}
        trade={
          screen.venue.key === "phoenix" ? <PhoenixPanel venue={screen.venue} exits={exits} /> : undefined
        }
      />
    </>
  );
}

export function LoanUnread({
  canAct,
  pending,
  onRetry,
  onRepay,
  onGiveUp,
}: {
  canAct: boolean;
  pending?: "repay" | "giveup";
  onRetry: () => void;
  onRepay: () => void;
  onGiveUp: () => void;
}) {
  return (
    <main className="screen">
      <h1 className="title">Could not read the Loan</h1>
      <p className="subtitle">The Solana network did not answer. We keep asking.</p>
      <div className="actions">
        {canAct ? (
          <>
            <Button
              variant="primary"
              disabled={pending !== undefined}
              onClick={onRepay}
              pending={pending === "repay"}
            >
              {pending === "repay" ? "Reading the Loan" : "Repay"}
            </Button>
            <Button
              variant="destructive"
              disabled={pending !== undefined}
              onClick={onGiveUp}
              pending={pending === "giveup"}
            >
              {pending === "giveup" ? "Reading the Loan" : "Sell Card to repay"}
            </Button>
          </>
        ) : null}
        <Button size="compact" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </main>
  );
}
