"use client";

import { formatAmount } from "@/lib/amount";
import { formatUsdc } from "@/lib/money";
import { marketDisplay } from "@/lib/pm/display";
import { type Market, type PmPick, type PmSide, sidePrice } from "@/lib/pm/market";
import { PLAY_MONEY_LABEL, SIMULATED_BET } from "@/lib/pm/outside";
import { Button } from "./Button";
import { MarketPicture, wholeCents } from "./MarketCard";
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

export function MarketPanel({
  market,
  side,
  onSide,
  now,
  wallet,
  balance,
  connect,
  getUsdc,
  onBet,
  onPlaced,
  funding,
  fundingReading = false,
}: {
  market: Market;
  side: PmSide;
  onSide: (side: PmSide) => void;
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
}) {
  const bet = useBet({ market, side, now, wallet, balance, onBet, onPlaced, funding });
  const { short, category, art } = marketDisplay(market, now);
  return (
    <div className="bet-panel">
      <div className="bp-market">
        <MarketPicture category={category} art={art} className="bp-pic" />
        <span className="bp-title">{short}</span>
      </div>
      <fieldset className="bp-sides">
        <legend className="visually-hidden">Your side</legend>
        {(["yes", "no"] as const).map((s) => (
          <Button
            key={s}
            size="compact"
            variant={s === side ? (s === "yes" ? "up" : "down") : "secondary"}
            aria-pressed={s === side}
            disabled={bet.busy}
            onClick={() => onSide(s)}
          >
            {s === "yes" ? "Yes" : "No"} {wholeCents(sidePrice(market, s, now))}
          </Button>
        ))}
      </fieldset>
      <BetPayWith bet={bet} funding={funding} reading={fundingReading} balance={balance} />
      <div className="bp-amount">
        <p className="bp-amount-top">
          <span>Amount</span>
          {wallet && balance !== undefined && (
            <span>
              {market.outside ? PLAY_MONEY_LABEL : "Balance"} {formatUsdc(balance)}
            </span>
          )}
        </p>
        <label className="bp-field">
          <span className="visually-hidden">Amount to bet in dollars</span>
          <span className="bp-sign" aria-hidden="true">
            $
          </span>
          <input
            className="bp-input"
            inputMode="decimal"
            autoComplete="off"
            value={bet.text}
            placeholder="0"
            disabled={bet.busy}
            onChange={(e) => bet.type(e.target.value)}
          />
        </label>
        {market.outside && <p className="bp-play">{SIMULATED_BET}</p>}
        <QuickBets
          range={bet.range}
          amount={bet.amount}
          busy={bet.busy}
          onPick={(a) => bet.pick(formatAmount(a))}
          max={bet.hasBalance}
        />
      </div>
      <BetPays bet={bet} side={side} />
      <BorrowLine bet={bet} funding={funding} />
      <CheckLine check={bet.check} getUsdc={getUsdc} play={market.outside !== undefined} />
      <PlaceBet bet={bet} connect={connect} />
    </div>
  );
}
