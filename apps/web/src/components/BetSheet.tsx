"use client";

import type { KeyboardEvent } from "react";
import { formatAmount } from "@/lib/amount";
import { formatUsdc } from "@/lib/money";
import type { Key } from "@/lib/pm/betSheet";
import { marketDisplay } from "@/lib/pm/display";
import { type Market, type PmPick, type PmSide, sidePrice } from "@/lib/pm/market";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { wholeCents } from "./MarketCard";
import { QuickBets } from "./QuickBets";
import { BetPays, type BetResult, CheckLine, PlaceBet, useBet } from "./useBet";

export type { BetResult } from "./useBet";

const KEYS: { key: Key; label: string }[] = [
  ..."123456789".split("").map((d) => ({ key: d as Key, label: d })),
  { key: ".", label: "Decimal point" },
  { key: "0", label: "0" },
  { key: "back", label: "Delete" },
];

/**
 * A bet on one side of a market on a phone (ticket 99, mockup B1), as a sheet over the market's screen: the side at its
 * price, the balance, the amount typed on a keypad or picked, what the bet pays if the side wins as one figure, and Place
 * bet. A wallet short of USDC is told by how much and where to get more; without a wallet the button connects one.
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
  const bet = useBet({ market, side, now, wallet, balance, onBet, onPlaced });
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
        <p className="bs-side">
          <span className={`bs-side-word ${side}`}>{side === "yes" ? "Yes" : "No"}</span> ·{" "}
          {wholeCents(sidePrice(market, side, now))}
        </p>
        {wallet && balance !== undefined && <p className="bs-balance">Balance {formatUsdc(balance)}</p>}
        <output className="bs-amount" aria-live="polite" aria-label="Amount to bet">
          ${bet.text || "0"}
        </output>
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
        <CheckLine check={bet.check} getUsdc={getUsdc} />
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
