"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { NETWORK } from "@/lib/config";
import { explorerTxUrl } from "@/lib/explorer";
import { formatCents } from "@/lib/money";
import { betOutcome } from "@/lib/predict/outcome";
import { betSummary, type StoredBet } from "@/lib/predict/store";
import { receiptBetResult } from "@/lib/predict/words";
import type { BetRead } from "@/lib/predictRun";
import {
  contractCents,
  resultTone,
  shortName,
  signedResult,
  tradeResult,
  tradeTitle,
} from "@/lib/receiptText";
import { betPath } from "@/lib/routes";
import { SIMULATED_TAG } from "@/lib/simulated";
import type { SimulatedTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { BackToCards } from "./BackToCards";
import { Button } from "./Button";
import { CardImage } from "./CardImage";
import { SaleSeal } from "./Seal";

/** The practice trade's line under the panel, and the practice bet's. */
export const PRACTICE_TRADE_LINE = "Practice result: not paid or taken from your wallet.";
export const PRACTICE_BET_LINE = "Practice bet: not paid to your wallet.";
export const PRACTICE_LOST_BET_LINE = "Practice bet: nothing was taken from your wallet.";

export type Tone = "profit" | "loss";

/** One line of the panel: a label at the left, the amount at the right. */
export type Row = {
  label: string;
  value: ReactNode;
  tone?: Tone;
  /** The bottom line of a group, slightly bolder. */
  strong?: boolean;
  /** Smaller steel text under the amount, such as the exact figure that reached the wallet. */
  detail?: string;
};

/** What a receipt says about the trade or bet the Loan paid for: its section inside the panel, and the line under the panel. */
export type ReceiptTail = { section: ReactNode; note?: string };

function RowList({ rows }: { rows: Row[] }) {
  return (
    <dl className="rcpt-rows">
      {rows.map((row) => (
        <div key={row.label} className={row.strong ? "rcpt-row strong" : "rcpt-row"}>
          <dt className="rcpt-label">{row.label}</dt>
          <dd className={row.tone ? `rcpt-value ${row.tone}` : "rcpt-value"}>
            {row.value}
            {row.detail ? <small className="rcpt-detail">{row.detail}</small> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A group of the panel with its own heading, set off from the group above by a brass hairline. */
export function ReceiptSection({
  title,
  practice,
  lead,
  rows,
  after,
}: {
  title: string;
  practice: boolean;
  /** Under the heading, above the rows: what the section is about. */
  lead?: ReactNode;
  rows: Row[];
  after?: ReactNode;
}) {
  return (
    <section className="rcpt-group rcpt-section">
      <h2 className="rcpt-head">
        {title} {practice ? <span className="sim-tag">{SIMULATED_TAG}</span> : null}
      </h2>
      {lead}
      <RowList rows={rows} />
      {after}
    </section>
  );
}

/** The trade the Loan paid for (practice on devnet, a Phoenix order on mainnet): its market and side, where it opened and closed, and its result. */
export function TradeSection({ trade }: { trade: SimulatedTrade }) {
  const result = tradeResult(trade);
  const rows: Row[] = [];
  if (trade.entryPrice !== undefined) rows.push({ label: "Opened at", value: formatCents(trade.entryPrice) });
  if (trade.exitPrice !== undefined) rows.push({ label: "Closed at", value: formatCents(trade.exitPrice) });
  if (result !== undefined)
    rows.push({
      label: "Result",
      value: signedResult(result),
      tone: resultTone(result),
    });
  return (
    <ReceiptSection
      title="Your trade"
      practice={trade.simulated}
      lead={<p className="rcpt-lead">{tradeTitle(trade)}</p>}
      rows={rows}
    />
  );
}

/** The bet the Loan paid for: the Player's outcome and question, Stake, Entry price, Result, and the way to follow it. */
export function BetSection({
  bet,
  read,
  practice,
}: {
  bet: StoredBet;
  read: BetRead | undefined;
  practice: boolean;
}) {
  if (bet.kind === "failed") {
    return (
      <section className="rcpt-group rcpt-section">
        <h2 className="rcpt-head">Your bet</h2>
        <p className="rcpt-text">{bet.message}</p>
      </section>
    );
  }
  const summary = betSummary(bet);
  const outcome = betOutcome(bet);
  const entry = read?.figures.entryPriceUsd;
  const result = read
    ? receiptBetResult(read.state, formatCents, bet.kind === "stand-in")
    : { value: "Reading…" };
  const rows: Row[] = [{ label: "Stake", value: formatCents(summary.amount) }];
  if (entry !== null && entry !== undefined) rows.push({ label: "Entry price", value: contractCents(entry) });
  rows.push({ label: "Result", ...result });
  return (
    <ReceiptSection
      title="Your bet"
      practice={practice}
      lead={
        <p className="rcpt-lead rcpt-bet">
          <span className={`rcpt-pick ${outcome.tone}`}>{outcome.label}</span>
          <span>{summary.title}</span>
        </p>
      }
      rows={rows}
      after={
        <Link className="rcpt-link" href={betPath(bet)}>
          Follow your bet <span aria-hidden="true">›</span>
        </Link>
      }
    />
  );
}

/**
 * The trade or bet section of a receipt, with the line that says its result is practice when it is: a trade or a bet is practice
 * on devnet only, since on mainnet it is a real order. A trade with nothing recorded and a bet
 * not yet read still have a section.
 */
export function receiptTail(input: {
  trade?: SimulatedTrade;
  bet?: StoredBet;
  read?: BetRead;
  devnet?: boolean;
}): ReceiptTail | undefined {
  const devnet = input.devnet ?? NETWORK === "devnet";
  if (input.trade) {
    return {
      section: <TradeSection trade={input.trade} />,
      note: input.trade.simulated ? PRACTICE_TRADE_LINE : undefined,
    };
  }
  if (input.bet) {
    const practice = devnet && input.bet.kind === "stand-in";
    return {
      section: <BetSection bet={input.bet} read={input.read} practice={practice} />,
      note: practice
        ? input.read?.state.kind === "lost"
          ? PRACTICE_LOST_BET_LINE
          : PRACTICE_BET_LINE
        : undefined,
    };
  }
  return undefined;
}

/** The Card's short name beside the title; a cut name opens in full on tap. */
function Name({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const { short, cut } = shortName(name);
  const full = name;
  if (!cut) return <p className="rcpt-name">{short}</p>;
  return (
    <button
      type="button"
      className="rcpt-name"
      aria-expanded={open}
      aria-label={full}
      onClick={() => setOpen((o) => !o)}
    >
      {open ? full : short} <span aria-hidden="true">›</span>
    </button>
  );
}

/** The one row that opens the closing transaction on the explorer. */
export function TransactionRow({
  signature,
  network,
  what,
  label = "View transaction",
}: {
  signature: string | undefined;
  network: "mainnet" | "devnet";
  /** What the transaction is ("sale", "repayment"), for the link's name. */
  what: string;
  label?: string;
}) {
  const href = signature ? explorerTxUrl(signature, network) : undefined;
  if (!href) return null;
  return (
    <a
      className="rcpt-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`View the ${what} on the explorer`}
    >
      {label} <span aria-hidden="true">↗</span>
    </a>
  );
}

/** The one primary button under a receipt. */
export function DoneButton({ href, secondary }: { href: string; secondary?: boolean }) {
  return (
    <Button variant={secondary ? "secondary" : "primary"} href={href}>
      Done
    </Button>
  );
}

/**
 * A closed Loan's screen: the head, one panel (the Loan's rows, the transaction, then the trade or bet), the practice line,
 * what else the screen has to say, and the buttons.
 */
export function ClosedReceipt({
  card,
  name,
  imageUrl,
  title,
  dim,
  sold,
  soldFor,
  how,
  rows,
  signature,
  signatureLabel,
  payout,
  network,
  what,
  tail,
  children,
  actions,
}: {
  card: string;
  name: string;
  imageUrl?: string;
  title: string;
  dim?: boolean;
  sold?: boolean;
  soldFor?: string;
  /** Who sold the Card, under its name. */
  how?: string;
  rows: Row[];
  signature?: string;
  /** The closing transaction's link text, "View transaction" when absent. */
  signatureLabel?: string;
  /** The Collect made from this screen: its own row, after the closing transaction's. */
  payout?: string;
  network: "mainnet" | "devnet";
  /** What the closing transaction is, in the words of its link. */
  what: string;
  tail?: ReceiptTail;
  /** Under the panel and its practice line: notes, a collection, an error. */
  children?: ReactNode;
  actions: ReactNode;
}) {
  const nameOf = useCardNames([{ card, name }]);
  const cardName = nameOf(card, name);
  const art = (
    <div className="rcpt-slab">
      <CardImage card={card} url={imageUrl} name={cardName} dim={dim} />
      {soldFor ? <SaleSeal amount={soldFor} /> : null}
    </div>
  );
  const heading = (
    <div className="rcpt-title">
      <h1 className="title">{title}</h1>
      {sold ? <p className="rcpt-name">{cardName}</p> : <Name name={cardName} />}
      {how ? <p className="rcpt-how">{how}</p> : null}
    </div>
  );
  const details = (
    <>
      <div className="rcpt-panel">
        {rows.length > 0 || signature || payout ? (
          <div className="rcpt-group">
            {rows.length > 0 ? <RowList rows={rows} /> : null}
            <TransactionRow signature={signature} network={network} what={what} label={signatureLabel} />
            <TransactionRow signature={payout} network={network} what="collection" label="View payout" />
          </div>
        ) : null}
        {tail?.section}
      </div>
      {tail?.note ? <p className="rcpt-note">{tail.note}</p> : null}
      {children}
      <div className="actions">{actions}</div>
    </>
  );
  if (sold) {
    return (
      <main className="screen rcpt-screen sold-receipt">
        <BackToCards />
        <div className="sold-layout">
          {art}
          <div className="sold-details">
            {heading}
            {details}
          </div>
        </div>
      </main>
    );
  }
  return (
    <main className="screen rcpt-screen">
      <div className="rcpt-top">
        <BackToCards className="stage-back" />
        {art}
        {heading}
      </div>
      {details}
    </main>
  );
}
