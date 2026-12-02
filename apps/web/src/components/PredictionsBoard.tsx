"use client";

import { type ReactNode, useSyncExternalStore } from "react";
import { formatDeadline } from "@/lib/borrow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { closesCountdown } from "@/lib/pm/bets";
import { type Market, marketQuote, type PmPick, yesPrice } from "@/lib/pm/market";
import type { TicketSelection } from "@/lib/ticketAddress";
import { BetPayout } from "./BetPayout";
import { Button } from "./Button";
import { RuleLine } from "./PmMarkets";
import { AnswerKey } from "./PredictionPanel";
import { SkLine } from "./Skeletons";

type Selection = Extract<TicketSelection, { tab: "predictions" }>;
const cents = (price: number) => `${(price * 100).toFixed(1)}¢`;
const WIDE = "(min-width: 1024px)";

/** Whether the window has room for the ticket beside the list. The server and the first paint say no. */
function useWide() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

function Chevron({ up }: { up?: boolean }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="predict-chevron"
      style={{ transform: up ? "rotate(-90deg)" : "rotate(90deg)" }}
    >
      <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

const closes = (m: Market, now: number) =>
  `Closes in ${closesCountdown(m.end, now)} · ${formatDeadline(BigInt(m.end))}`;

/** The chosen market's bet: Yes and No, the wallet's balance, the amount, what it pays and costs, and Place bet. */
function Ticket({
  market,
  side,
  now,
  balance,
  amount,
  amountArea,
  busy,
  disabled,
  connect,
  onSelect,
  onBuy,
}: {
  market: Market;
  side: "yes" | "no" | undefined;
  now: number;
  balance: bigint | undefined;
  amount: bigint | undefined;
  amountArea: ReactNode;
  busy: boolean;
  disabled: boolean;
  connect?: () => void;
  onSelect: (side: "yes" | "no") => void;
  onBuy: (pick: PmPick) => void;
}) {
  const yes = yesPrice(market, now);
  let terms: ReturnType<typeof marketQuote> | undefined;
  if (side && amount !== undefined) {
    try {
      terms = marketQuote(market, side, Number(amount), now);
    } catch {
      terms = undefined;
    }
  }
  return (
    <div className="pb-ticket">
      <fieldset className="answer-keys" aria-label="Your answer">
        {(["yes", "no"] as const).map((s) => (
          <AnswerKey
            key={s}
            label={s === "yes" ? "Yes" : "No"}
            price={cents(s === "yes" ? yes : 1 - yes)}
            on={side === s}
            disabled={busy}
            onClick={() => onSelect(s)}
          />
        ))}
      </fieldset>
      {connect ? (
        <Button variant="primary" className="place-bet" onClick={connect} aria-haspopup="dialog">
          Connect wallet to bet
        </Button>
      ) : (
        <TicketAmount
          market={market}
          side={side}
          balance={balance}
          amount={amount}
          amountArea={amountArea}
          terms={terms}
          disabled={disabled}
          onBuy={onBuy}
        />
      )}
    </div>
  );
}

/** The bet's amount, what it pays and costs, and Place bet. */
function TicketAmount({
  market,
  side,
  balance,
  amount,
  amountArea,
  terms,
  disabled,
  onBuy,
}: {
  market: Market;
  side: "yes" | "no" | undefined;
  balance: bigint | undefined;
  amount: bigint | undefined;
  amountArea: ReactNode;
  terms: ReturnType<typeof marketQuote> | undefined;
  disabled: boolean;
  onBuy: (pick: PmPick) => void;
}) {
  const label = side === "yes" ? "Yes" : "No";
  return (
    <>
      {balance !== undefined && <p className="pb-balance-line">Balance {formatUsdc(balance)}</p>}
      {amountArea}
      <div className="pb-receipt" aria-live="polite">
        <span className="pb-pays">
          {terms ? (
            <BetPayout label={label} payout={BigInt(terms.payout)} minimum={BigInt(terms.minimum)} />
          ) : (
            side && amount !== undefined && "A payout is unavailable for this amount."
          )}
        </span>
        {terms && <span className="pb-fee">Fee {formatOwed(BigInt(terms.fee))}</span>}
      </div>
      <Button
        variant="primary"
        className="place-bet"
        sweep
        disabled={disabled || !side || !terms}
        onClick={() => {
          if (side && terms)
            onBuy({
              market: market.market,
              side,
              minimum: terms.minimum,
              title: market.title,
              end: market.end,
            });
        }}
      >
        {amount !== undefined ? `Place bet · ${formatUsdc(amount)}` : "Place bet"}
      </Button>
    </>
  );
}

export function MarketsFailed({ retry }: { retry: () => void }) {
  return (
    <div className="predict-list">
      <p role="alert">We could not load the markets.</p>
      <Button size="small" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

/** The list's rows as bars, for as long as the markets are being read. */
export function MarketsSkeleton() {
  return (
    <section aria-busy="true" aria-label="Loading markets" className="pb-list">
      {["78%", "64%", "85%"].map((width) => (
        <div className="pb-row" key={width}>
          <SkLine width={width} />
          <SkLine width="45%" />
        </div>
      ))}
    </section>
  );
}

/**
 * The Predictions page's markets (mockup option B). A phone shows one list: the chosen market expands in place into its
 * ticket and the others stay as rows. A wide window keeps the list whole and puts the ticket in a panel beside it.
 */
export function PredictionsBoard({
  markets,
  failed,
  retry,
  now,
  selection,
  onSelect,
  balance,
  amount,
  amountArea,
  busy,
  disabled,
  connect,
  onBuy,
}: {
  /** The markets open now; undefined while they are being read. */
  markets: Market[] | undefined;
  failed: boolean;
  retry: () => void;
  now: number;
  selection: Selection;
  onSelect: (next: Selection) => void;
  balance: bigint | undefined;
  amount: bigint | undefined;
  amountArea: ReactNode;
  busy: boolean;
  disabled: boolean;
  /** No wallet is connected: the bet's button connects one, and no amount is asked. */
  connect?: () => void;
  onBuy: (pick: PmPick) => void;
}) {
  const wide = useWide();
  if (!markets) return failed ? <MarketsFailed retry={retry} /> : <MarketsSkeleton />;
  if (markets.length === 0) return <p role="status">No markets are open.</p>;
  const chosen = markets.find((m) => m.market === selection.market) ?? markets[0];
  if (!chosen) return null;
  const ticket = (
    <Ticket
      market={chosen}
      side={selection.side}
      now={now}
      balance={balance}
      amount={amount}
      amountArea={amountArea}
      busy={busy}
      disabled={disabled}
      connect={connect}
      onSelect={(side) => onSelect({ tab: "predictions", market: chosen.market, side })}
      onBuy={onBuy}
    />
  );
  return (
    <div className="pb">
      <div className="pb-main">
        {failed && (
          <p role="alert">
            We could not refresh the market prices.{" "}
            <Button size="small" onClick={retry}>
              Try again
            </Button>
          </p>
        )}
        <h2 className="predict-heading pb-heading">Open markets</h2>
        <ul className="pb-list">
          {markets.map((m) => {
            const on = m.market === chosen.market;
            if (on && !wide)
              return (
                <li key={m.market} className="pb-row on">
                  <div className="pb-open-head">
                    <h3 className="predict-question">{m.title}</h3>
                    <Chevron up />
                  </div>
                  <p className="predict-subline">{closes(m, now)}</p>
                  <RuleLine market={m} sourceInfo />
                  {ticket}
                </li>
              );
            const yes = yesPrice(m, now);
            return (
              <li key={m.market} className={on ? "pb-row on" : "pb-row"}>
                <button
                  type="button"
                  className="pb-row-btn"
                  aria-pressed={on}
                  disabled={busy}
                  onClick={() => onSelect({ tab: "predictions", market: m.market })}
                >
                  <span className="pb-q">{m.title}</span>
                  <Chevron up={on} />
                  <span className="pb-closes">{closes(m, now)}</span>
                  <span className="pb-prices">
                    <span className="tone-profit">Yes {cents(yes)}</span>
                    <span className="tone-loss">No {cents(1 - yes)}</span>
                  </span>
                </button>
                <RuleLine market={m} sourceInfo />
              </li>
            );
          })}
        </ul>
      </div>
      {wide && (
        <aside className="pb-panel" aria-label="Bet">
          <h3 className="predict-question">{chosen.title}</h3>
          <p className="predict-subline">{closes(chosen, now)}</p>
          {ticket}
        </aside>
      )}
    </div>
  );
}
