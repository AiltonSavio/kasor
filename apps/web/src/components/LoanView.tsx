"use client";

import { useState } from "react";
import { NETWORK } from "@/lib/config";
import type { ExitIntent, LoanScreen, VenueView } from "@/lib/loanModel";
import { formatOwed, formatUsdc } from "@/lib/money";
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
import { type LoanActions, OpenLoan, PhoenixPanel, PmPanel } from "./LoanLayout";
import { ClosedReceipt, DoneButton, type ReceiptTail, receiptTail } from "./Receipt";
import { SaleConfirm } from "./SaleConfirm";
import { ShareCardButton } from "./ShareCardButton";
import { CardScreenSkeleton } from "./Skeletons";
import { SoldView } from "./SoldView";
import { Stage } from "./Stage";
import { useLoanExits } from "./useLoanExits";
import { useOpenLoan } from "./useOpenLoan";
import { useLoanReceipt } from "./useReceipt";
import { useWallet } from "./WalletContext";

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

/** The Venue when it is a perps trade (practice or Phoenix). */
const tradeVenue = (venue: VenueView) =>
  venue.key === "practice" || venue.key === "phoenix" ? venue : undefined;

/** The receipt's tail and the shared card's Venue for a Loan that ended. */
function endedVenue(venue: VenueView, actions: LoanActions, ofThisLoan = true) {
  const devnet = NETWORK === "devnet";
  if (venue.key === "pm")
    return {
      tail: venue.checking
        ? undefined
        : { section: <PmPanel venue={venue} actions={actions} open={false} /> },
      share: undefined,
    };
  if (!ofThisLoan) return { tail: undefined, share: undefined };
  const shown =
    venue.key === "predict"
      ? { bet: venue.bet, read: venue.read }
      : { trade: tradeVenue(venue)?.trade, bet: undefined, read: undefined };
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
  const actions: LoanActions = {
    busy: exits.busy,
    locked: exits.busy !== undefined || !!exits.action.wait,
    repay: exits.repay,
    openSale: exits.openSale,
    claimWinnings: exits.claimWinnings,
    takeWinnings: exits.takeWinnings,
    closeTrade: exits.closeTrade,
    claimed: () => {
      void model.readNow("stored");
      void model.readNow("venue:read");
    },
  };
  const actionLayer = (
    <ActionWait action={exits.action} card={{ address: card, imageUrl: info.imageUrl, name: info.name }} />
  );
  if (screen.kind === "sold-here" || screen.kind === "returned-here" || screen.kind === "closed")
    return (
      <>
        {screen.kind === "closed" ? actionLayer : null}
        <EndedLoan card={card} screen={screen} actions={actions} onCollect={exits.collect} />
      </>
    );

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

  const trade = tradeVenue(screen.venue);
  return (
    <>
      <OpenLoan
        screen={screen}
        actions={actions}
        receipt={borrowReceipt}
        steps={trade ? <TradeSteps trade={trade.trade} practice={trade.key === "practice"} /> : undefined}
        facts={<CardData card={card} />}
      />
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

/** A Loan that ended: its receipt, whether the Exit ran on this screen or the Loan was found closed. */
export function EndedLoan({
  card,
  screen,
  actions,
  onCollect,
}: {
  card: string;
  screen: Extract<LoanScreen, { kind: "sold-here" | "returned-here" | "closed" }>;
  actions: LoanActions;
  onCollect: () => void;
}) {
  const info = screen.card;
  const devnet = NETWORK === "devnet";
  if (screen.kind === "closed") {
    const { tail, share } = endedVenue(screen.venue, actions, screen.ofThisLoan);
    return (
      <ClosedLoan
        card={card}
        screen={screen}
        tail={tail}
        venue={share}
        busy={actions.locked}
        onCollect={onCollect}
        trade={
          screen.venue.key === "phoenix" ? <PhoenixPanel venue={screen.venue} actions={actions} /> : undefined
        }
      />
    );
  }
  const { tail, share } = endedVenue(screen.venue, actions);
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
              principal: tradeVenue(screen.venue)?.trade.collateral,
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
