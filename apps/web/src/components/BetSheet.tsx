"use client";

import type { KeyboardEvent } from "react";
import { formatAmount } from "@/lib/amount";
import { formatUsdc } from "@/lib/money";
import type { Key } from "@/lib/pm/betSheet";
import { marketDisplay } from "@/lib/pm/display";
import { type Market, type PmPick, type PmSide, sidePrice } from "@/lib/pm/market";
import { PLAY_MONEY_LABEL, SIMULATED_BET } from "@/lib/pm/outside";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { wholeCents } from "./MarketCard";
import { QuickBets } from "./QuickBets";
import {
  type BetFunding,
  BetPays,
  BetPayWith,
  type BetResult,
  BorrowLine,
  CheckLine,
  PlaceBet,
  useBet,
} from "./useBet";

export type { BetResult } from "./useBet";

const KEYS: { key: Key; label: string }[] = [
  ..."123456789".split("").map((d) => ({ key: d as Key, label: d })),
  { key: ".", label: "Decimal point" },
  { key: "0", label: "0" },
  { key: "back", label: "Delete" },
];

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
  funding,
  fundingReading = false,
}: {
  open?: boolean;
  market: Market;
  side: PmSide;
  now: number;
  wallet: boolean;
  balance: bigint | undefined;
  connect: () => void;
  getUsdc?: () => void;
  onBet: (pick: PmPick, amount: bigint) => Promise<BetResult>;
  onPlaced: (signature: string) => void;
  funding?: BetFunding;
  /** The Player's Cards are still being read: their tiles show as placeholders. */
  fundingReading?: boolean;
  onClose: () => void;
}) {
  const bet = useBet({ market, side, now, wallet, balance, onBet, onPlaced, funding });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key === "Backspace" ? "back" : e.key === "," ? "." : e.key;
    if (key !== "back" && key !== "." && !/^\d$/.test(key)) return;
    e.preventDefault();
    bet.press(key);
  };
  return (
    <Dialog open={open} title={marketDisplay(market, now).short} onClose={onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: typing digits anywhere in the sheet types the amount, as the keypad does */}
      <div className={`bet-sheet ${side}`} onKeyDown={onKeyDown}>
        <div className="bs-top">
          <p className="bs-side">
            <span className={`bs-side-word ${side}`}>{side === "yes" ? "Yes" : "No"}</span> ·{" "}
            {wholeCents(sidePrice(market, side, now))}
          </p>
          {market.outside ? (
            balance !== undefined && (
              <p className="bs-balance">
                {PLAY_MONEY_LABEL} {formatUsdc(balance)}
              </p>
            )
          ) : funding?.cards.length ? (
            <p className="bs-balance">Or borrow from a Card</p>
          ) : (
            wallet && balance !== undefined && <p className="bs-balance">Balance {formatUsdc(balance)}</p>
          )}
        </div>
        <BetPayWith bet={bet} funding={funding} reading={fundingReading} balance={balance} />
        <output className="bs-amount" aria-live="polite" aria-label="Amount to bet">
          ${bet.text || "0"}
        </output>
        {market.outside && <p className="bs-play">{SIMULATED_BET}</p>}
        <QuickBets
          range={bet.range}
          amount={bet.amount}
          busy={bet.busy}
          onPick={(a) => bet.pick(formatAmount(a))}
          max={bet.hasBalance}
        />
        <div className="bs-keys">
          {KEYS.map(({ key, label }) => (
            <Button
              key={key}
              size="compact"
              className="bs-key"
              aria-label={label}
              disabled={bet.busy}
              onClick={() => bet.press(key)}
            >
              {key === "back" ? <DeleteGlyph /> : key}
            </Button>
          ))}
        </div>
        <BetPays bet={bet} side={side} />
        <BorrowLine bet={bet} funding={funding} />
        <CheckLine check={bet.check} getUsdc={getUsdc} play={market.outside !== undefined} />
        <PlaceBet bet={bet} connect={connect} sweep />
      </div>
    </Dialog>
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
