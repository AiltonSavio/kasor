"use client";

import { useState } from "react";
import { parseAmount } from "@/lib/amount";
import { formatCents, formatOwed, formatUsdc } from "@/lib/money";
import { type BetCheck, betCheck, MIN_BET, pressKey, QUICK_TOP } from "@/lib/pm/betSheet";
import { type Market, marketQuote, type PmPick, type PmSide } from "@/lib/pm/market";
import { SIMULATED_SHORT } from "@/lib/pm/outside";
import { WORLD_MIN_BET } from "@/lib/pm/worldBets";
import { formatContracts } from "@/lib/predict/view";
import { Button } from "./Button";
import { Info } from "./Info";

export type BetResult = { placed: true; signature: string } | { placed: false; maybe: boolean };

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
}: {
  market: Market;
  side: PmSide;
  now: number;
  wallet: boolean;
  balance: bigint | undefined;
  onBet: (pick: PmPick, amount: bigint) => Promise<BetResult>;
  onPlaced: (signature: string) => void;
}) {
  const [text, setText] = useState("5");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  const amount = parseAmount(text);
  const min = market.outside ? WORLD_MIN_BET : MIN_BET;
  const check = betCheck({ wallet, balance, amount, min });
  let terms: ReturnType<typeof marketQuote> | undefined;
  if (amount !== undefined && amount > 0n) {
    try {
      terms = marketQuote(market, side, Number(amount), now);
    } catch {}
  }
  const hasBalance = balance !== undefined && balance >= min;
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
    range: { min, max: balance !== undefined && hasBalance ? balance : QUICK_TOP },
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
  const words = "Place bet";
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
