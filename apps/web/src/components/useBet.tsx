"use client";

import { useState } from "react";
import { parseAmount } from "@/lib/amount";
import { formatCents, formatOwed, formatUsdc } from "@/lib/money";
import { type BetCheck, betCheck, MIN_BET, pressKey, QUICK_TOP } from "@/lib/pm/betSheet";
import { type Market, marketQuote, type PmPick, type PmSide } from "@/lib/pm/market";
import { formatContracts } from "@/lib/predict/view";
import { Button } from "./Button";
import { Info } from "./Info";

export type BetResult = { placed: true; signature: string } | { placed: false; maybe: boolean };

const NOT_PLACED = "Your bet was not placed, and nothing was spent.";
const UNCONFIRMED = "We could not confirm your bet. Check your bet on this market before betting again.";

/**
 * A bet on one side of a market, shared by the phone's sheet and the wide screen's panel (ticket 99): the amount as typed,
 * whether it can be bet, what it pays, and placing it. What is signed is the direct bet of ticket 66, unchanged.
 */
export function useBet({
  market,
  side,
  now,
  wallet,
  balance,
  onBet,
  onPlaced,
}: {
  market: Market;
  side: PmSide;
  now: number;
  wallet: boolean;
  /** The wallet's USDC; undefined while it is read or without a wallet. */
  balance: bigint | undefined;
  onBet: (pick: PmPick, amount: bigint) => Promise<BetResult>;
  onPlaced: (signature: string) => void;
}) {
  const [text, setText] = useState("5");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  const amount = parseAmount(text);
  const check = betCheck({ wallet, balance, amount, min: MIN_BET });
  let terms: ReturnType<typeof marketQuote> | undefined;
  // a quote throws for an amount the pool cannot take, and the amount is then not offered
  if (amount !== undefined && amount > 0n) {
    try {
      terms = marketQuote(market, side, Number(amount), now);
    } catch {}
  }
  const hasBalance = balance !== undefined && balance >= MIN_BET;
  // each key builds on the amount as it stands after the last one, even before a render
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
    range: { min: MIN_BET, max: hasBalance ? balance : QUICK_TOP },
    /** One key of the keypad or the keyboard. */
    press: (key: string) => write((t) => pressKey(t, key)),
    /** A whole amount typed in a field, kept to dollars and two cents digits. */
    type: (typed: string) => write(() => [...typed].reduce(pressKey, "")),
    pick: (dollars: string) => write(() => dollars),
    async place() {
      if (check.kind !== "ok" || !terms) return;
      setBusy(true);
      setSaid(undefined);
      try {
        const result = await onBet(
          { market: market.market, side, minimum: terms.minimum, title: market.title, end: market.end },
          amount ?? 0n,
        );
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

/** What the bet pays if the side wins, as one figure, with the shares, the fee and the minimum behind ⓘ. */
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
            About {formatContracts(BigInt(terms.payout))} shares, each paying $1 if the market settles on{" "}
            {label}. The fee is {formatOwed(BigInt(terms.fee))}. If the price moves before your bet is placed,
            your minimum payout is {formatUsdc(BigInt(terms.minimum))}; the bet will not go through at less. A
            loss pays nothing.
          </Info>
        </span>
      ) : (
        <span className="bs-pays-figure muted">–</span>
      )}
    </div>
  );
}

/** Why the amount cannot be bet yet, in one line, with the way to more USDC when the wallet is short. */
export function CheckLine({ check, getUsdc }: { check: BetCheck; getUsdc?: () => void }) {
  if (check.kind === "under")
    return <p className="bs-check muted">The smallest bet is {formatUsdc(check.min)}.</p>;
  if (check.kind !== "short") return null;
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

/**
 * The bet's one action: Place bet with the amount, or Connect wallet without a wallet; and why it failed, if it did. It
 * sweeps in the phone's sheet, the main action over the screen; beside the market's sweeping chance on a wide screen it
 * holds still, so the screen keeps one sweep of each kind (ticket 101).
 */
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
  const label = amount !== undefined && amount > 0n ? `Place bet · ${formatUsdc(amount)}` : "Place bet";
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
