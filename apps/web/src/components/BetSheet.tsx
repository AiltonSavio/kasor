"use client";

import { type KeyboardEvent, useState } from "react";
import { formatAmount, parseAmount } from "@/lib/amount";
import { formatCents, formatOwed, formatUsdc } from "@/lib/money";
import { betCheck, type Key, pressKey } from "@/lib/pm/betSheet";
import { marketDisplay } from "@/lib/pm/display";
import { type Market, marketQuote, type PmPick, type PmSide, yesPrice } from "@/lib/pm/market";
import { formatContracts } from "@/lib/predict/view";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Info } from "./Info";
import { QuickBets } from "./QuickBets";

/** The smallest bet a wallet places with its own USDC. */
export const MIN_BET = 1_000_000n;

export type BetResult = { placed: true; signature: string } | { placed: false; maybe: boolean };

const KEYS: { key: Key; label: string }[] = [
  ..."123456789".split("").map((d) => ({ key: d as Key, label: d })),
  { key: ".", label: "Decimal point" },
  { key: "0", label: "0" },
  { key: "back", label: "Delete" },
];

const NOT_PLACED = "Your bet was not placed, and nothing was spent.";
const UNCONFIRMED = "We could not confirm your bet. Check your bet on this market before betting again.";

/**
 * A bet on one side of a market (ticket 99, mockup B1), as a sheet over the market's screen: the side at its price, the
 * balance, the amount typed on a keypad or picked, what the bet pays if the side wins as one figure, and Place bet. A
 * wallet short of USDC is told by how much and where to get more; without a wallet the button connects one. What is signed
 * is the direct bet of ticket 66, unchanged.
 */
export function BetSheet({
  open = true,
  market,
  side,
  now,
  wallet,
  balance,
  connect,
  getUsdc,
  onBet,
  onPlaced,
  onClose,
}: {
  /** Kept mounted while closed, so the dialog closes and gives focus back to what opened it. */
  open?: boolean;
  market: Market;
  side: PmSide;
  now: number;
  /** Whether a wallet is connected. */
  wallet: boolean;
  /** The wallet's USDC; undefined while it is read or without a wallet. */
  balance: bigint | undefined;
  connect: () => void;
  /** Where a wallet short of USDC gets more (devnet's account dialog); none on mainnet. */
  getUsdc?: () => void;
  onBet: (pick: PmPick, amount: bigint) => Promise<BetResult>;
  onPlaced: (signature: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("5");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  const label = side === "yes" ? "Yes" : "No";
  const yes = yesPrice(market, now);
  const price = side === "yes" ? yes : 1 - yes;
  const amount = parseAmount(text);
  const check = betCheck({ wallet, balance, amount, min: MIN_BET });
  let terms: ReturnType<typeof marketQuote> | undefined;
  if (amount !== undefined && amount > 0n) {
    try {
      terms = marketQuote(market, side, Number(amount), now);
    } catch {
      terms = undefined;
    }
  }
  const hasBalance = balance !== undefined && balance >= MIN_BET;
  const range = { min: MIN_BET, max: hasBalance ? balance : 15_000_000n };
  const type = (key: string) => {
    if (busy) return;
    setSaid(undefined);
    setText((t) => pressKey(t, key));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key === "Backspace" ? "back" : e.key === "," ? "." : e.key;
    if (key !== "back" && key !== "." && !/^\d$/.test(key)) return;
    e.preventDefault();
    type(key);
  };
  const place = async () => {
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
  };
  return (
    <Dialog open={open} title={marketDisplay(market, now).short} onClose={onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: typing digits anywhere in the sheet types the amount, as the keypad does */}
      <div className={`bet-sheet ${side}`} onKeyDown={onKeyDown}>
        <p className="bs-side">
          <span className={`bs-side-word ${side}`}>{label}</span> · {Math.round(price * 100)}¢
        </p>
        {wallet && balance !== undefined && <p className="bs-balance">Balance {formatUsdc(balance)}</p>}
        <output className="bs-amount" aria-live="polite" aria-label="Amount to bet">
          ${text || "0"}
        </output>
        <QuickBets
          range={range}
          amount={amount}
          busy={busy}
          onPick={(a) => {
            setSaid(undefined);
            setText(formatAmount(a));
          }}
          max={hasBalance}
        />
        <div className="bs-keys">
          {KEYS.map(({ key, label: name }) => (
            <Button
              key={key}
              size="compact"
              className="bs-key"
              aria-label={name}
              disabled={busy}
              onClick={() => type(key)}
            >
              {key === "back" ? <DeleteGlyph /> : key}
            </Button>
          ))}
        </div>
        <div className="bs-pays" aria-live="polite">
          <span className="bs-pays-label">If {label} wins</span>
          {terms ? (
            <span className="bs-pays-value">
              <span className="bs-pays-figure">{formatCents(BigInt(terms.payout))}</span>
              <Info label="what the bet buys">
                About {formatContracts(BigInt(terms.payout))} shares, each paying $1 if the market settles on{" "}
                {label}. The fee is {formatOwed(BigInt(terms.fee))}. If the price moves before your bet is
                placed, your minimum payout is {formatUsdc(BigInt(terms.minimum))}; the bet will not go
                through at less. A loss pays nothing.
              </Info>
            </span>
          ) : (
            <span className="bs-pays-figure muted">–</span>
          )}
        </div>
        <CheckLine check={check} getUsdc={getUsdc} />
        {said && (
          <p className="bs-said" role="alert">
            {said}
          </p>
        )}
        {check.kind === "connect" ? (
          <Button variant="primary" className="bs-place" onClick={connect} aria-haspopup="dialog">
            Connect wallet to bet
          </Button>
        ) : (
          <Button
            variant="primary"
            className="bs-place"
            sweep
            disabled={check.kind !== "ok" || !terms}
            pending={busy}
            onClick={place}
          >
            {amount !== undefined && amount > 0n ? `Place bet · ${formatUsdc(amount)}` : "Place bet"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

/** Why the amount cannot be bet yet, in one line, with the way to more USDC when the wallet is short. */
function CheckLine({ check, getUsdc }: { check: ReturnType<typeof betCheck>; getUsdc?: () => void }) {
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

function DeleteGlyph() {
  return (
    <svg width="26" height="20" viewBox="0 0 26 20" fill="none" aria-hidden="true">
      <path
        d="M8 2h15a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H8l-6-8z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M12 7l6 6M18 7l-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
