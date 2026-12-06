"use client";

import { useState } from "react";
import { parseAmount } from "@/lib/amount";
import type { Limits } from "@/lib/borrow";
import { formatCents, formatOwed, formatUsdc } from "@/lib/money";
import type { PaySource } from "@/lib/packSplit/pay";
import { type BetCheck, betCheck, MIN_BET, pressKey, QUICK_TOP } from "@/lib/pm/betSheet";
import type { BetCard } from "@/lib/pm/borrowToBet";
import { type Market, marketQuote, type PmPick, type PmSide } from "@/lib/pm/market";
import { SIMULATED_SHORT } from "@/lib/pm/outside";
import { WORLD_MIN_BET } from "@/lib/pm/worldBets";
import { formatContracts } from "@/lib/predict/view";
import { Button } from "./Button";
import { Info } from "./Info";
import { BorrowTerms, PayWith } from "./PayWith";

export type BetResult = { placed: true; signature: string } | { placed: false; maybe: boolean };

/** What can pay for a bet beside the wallet: the Player's Cards that can borrow for this market, and the one chosen. */
export type BetFunding = {
  cards: BetCard[];
  chosen: BetCard | undefined;
  pick: (source: PaySource) => void;
  limits: Limits;
  /** Opens the chosen Card's ticket on this market and side, where the Borrow places the bet. */
  borrow: (card: BetCard, pick: PmPick, amount: bigint) => void;
};

const NOT_PLACED = "Your bet was not placed, and nothing was spent.";
const UNCONFIRMED = "We could not confirm your bet. Check your bet on this market before betting again.";

export function useBet({
  market,
  side,
  now,
  wallet,
  balance,
  onBet,
  onPlaced,
  funding,
}: {
  market: Market;
  side: PmSide;
  now: number;
  wallet: boolean;
  balance: bigint | undefined;
  onBet: (pick: PmPick, amount: bigint) => Promise<BetResult>;
  onPlaced: (signature: string) => void;
  funding?: BetFunding;
}) {
  const [text, setText] = useState("5");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  const amount = parseAmount(text);
  const card = funding?.chosen;
  const lends = card?.range;
  const min = market.outside ? WORLD_MIN_BET : MIN_BET;
  const check = betCheck({ wallet, balance, amount, min, lends });
  let terms: ReturnType<typeof marketQuote> | undefined;
  if (amount !== undefined && amount > 0n) {
    try {
      terms = marketQuote(market, side, Number(amount), now);
    } catch {}
  }
  const hasBalance = lends !== undefined || (balance !== undefined && balance >= min);
  const write = (next: (text: string) => string) => {
    if (busy) return;
    setSaid(undefined);
    setText(next);
  };
  return {
    text,
    amount,
    check,
    terms,
    busy,
    said,
    hasBalance,
    card,
    range: lends ?? { min, max: balance !== undefined && hasBalance ? balance : QUICK_TOP },
    press: (key: string) => write((t) => pressKey(t, key)),
    type: (typed: string) => write(() => [...typed].reduce(pressKey, "")),
    pick: (dollars: string) => write(() => dollars),
    async place() {
      if (check.kind !== "ok" || !terms) return;
      const pick = {
        market: market.market,
        side,
        minimum: terms.minimum,
        title: market.title,
        end: market.end,
      };
      if (card && funding) {
        setBusy(true);
        funding.borrow(card, pick, amount ?? 0n);
        return;
      }
      setBusy(true);
      setSaid(undefined);
      try {
        const result = await onBet(pick, amount ?? 0n);
        if (result.placed) onPlaced(result.signature);
        else setSaid(result.maybe ? UNCONFIRMED : NOT_PLACED);
      } catch {
        setSaid(NOT_PLACED);
      } finally {
        setBusy(false);
      }
    },
  };
}

export type Bet = ReturnType<typeof useBet>;

export function BetPays({ bet, side }: { bet: Bet; side: PmSide }) {
  const label = side === "yes" ? "Yes" : "No";
  const { terms } = bet;
  return (
    <div className="bs-pays" aria-live="polite">
      <span className="bs-pays-label">If {label} wins</span>
      {terms ? (
        <span className="bs-pays-value">
          <span className="bs-pays-figure">{formatCents(BigInt(terms.payout))}</span>
          <Info label="what the bet buys">
            {formatContracts(BigInt(terms.payout))} shares, each paying $1 if {label} wins. The fee is{" "}
            {formatOwed(BigInt(terms.fee))}.
          </Info>
        </span>
      ) : (
        <span className="bs-pays-figure muted">–</span>
      )}
    </div>
  );
}

export function CheckLine({
  check,
  getUsdc,
  play = false,
}: {
  check: BetCheck;
  getUsdc?: () => void;
  /** The bet is paid with play money: there is no USDC to add. */
  play?: boolean;
}) {
  if (check.kind === "under")
    return <p className="bs-check muted">The smallest bet is {formatUsdc(check.min)}.</p>;
  if (check.kind === "over")
    return <p className="bs-check">This Card can borrow up to {formatUsdc(check.max)}.</p>;
  if (check.kind !== "short") return null;
  if (play)
    return (
      <div className="bs-short">
        <p className="bs-check">
          You're {formatUsdc(check.by)} {SIMULATED_SHORT}.
        </p>
      </div>
    );
  return (
    <div className="bs-short">
      <p className="bs-check">You're {formatUsdc(check.by)} short.</p>
      {getUsdc ? (
        <Button size="small" onClick={getUsdc} aria-haspopup="dialog">
          Get devnet USDC
        </Button>
      ) : (
        <p className="muted bs-check-how">Add USDC to this wallet to bet.</p>
      )}
    </div>
  );
}

export function PlaceBet({
  bet,
  connect,
  sweep = false,
}: {
  bet: Bet;
  connect: () => void;
  sweep?: boolean;
}) {
  const { check, amount } = bet;
  const words = bet.card ? "Borrow & bet" : "Place bet";
  const label = amount !== undefined && amount > 0n ? `${words} · ${formatUsdc(amount)}` : words;
  const place = {
    className: "bs-place",
    disabled: check.kind !== "ok" || !bet.terms,
    pending: bet.busy,
    onClick: bet.place,
  };
  return (
    <>
      {bet.said && (
        <p className="bs-said" role="alert">
          {bet.said}
        </p>
      )}
      {check.kind === "connect" ? (
        <Button variant="primary" className="bs-place" onClick={connect} aria-haspopup="dialog">
          Connect wallet to bet
        </Button>
      ) : sweep ? (
        <Button variant="primary" sweep {...place}>
          {label}
        </Button>
      ) : (
        <Button variant="primary" {...place}>
          {label}
        </Button>
      )}
    </>
  );
}

/** The wallet and the Cards that can pay for the bet; nothing when no Card can borrow for this market. */
export function BetPayWith({
  bet,
  funding,
  reading = false,
  balance,
}: {
  bet: Bet;
  funding: BetFunding | undefined;
  reading?: boolean;
  balance: bigint | undefined;
}) {
  if (reading)
    return (
      <div className="bs-pay">
        <PayWith
          pay={undefined}
          balance={balance}
          failed={undefined}
          onRetry={() => undefined}
          reading
          disabled
          onPick={() => undefined}
        />
      </div>
    );
  if (!funding || funding.cards.length === 0) return null;
  const chosen = funding.chosen;
  return (
    <div className="bs-pay">
      <PayWith
        pay={{
          wallet: { balance, enough: true },
          cards: funding.cards.map((c) => ({ reveal: c.reveal, max: c.range.max })),
          chosen: chosen ? { kind: "card", card: chosen.reveal.card.address } : { kind: "wallet" },
        }}
        balance={balance}
        failed={undefined}
        onRetry={() => undefined}
        reading={false}
        disabled={bet.busy}
        onPick={funding.pick}
      />
    </div>
  );
}

/** With a Card paying: the amount borrowed, its fee and when the Loan is due. */
export function BorrowLine({ bet, funding }: { bet: Bet; funding: BetFunding | undefined }) {
  const chosen = funding?.chosen;
  if (!funding || !chosen || bet.amount === undefined || bet.check.kind !== "ok") return null;
  return <BorrowTerms reveal={chosen.reveal} limits={funding.limits} price={bet.amount} />;
}
