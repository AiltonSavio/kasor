"use client";

import { type ReactNode, useState, useSyncExternalStore } from "react";
import { formatDeadline } from "@/lib/borrow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { closesCountdown } from "@/lib/pm/bets";
import { MARKET_CHIPS, type MarketChip, marketDisplay, marketsFor } from "@/lib/pm/display";
import { type Market, marketQuote, type PmPick, yesPrice } from "@/lib/pm/market";
import { HOME } from "@/lib/routes";
import type { TicketSelection } from "@/lib/ticketAddress";
import { BetPayout } from "./BetPayout";
import { Button, buttonClass } from "./Button";
import { ChipGlyph, MarketCard, MarketChips } from "./MarketCard";
import { RuleLine } from "./PmMarkets";
import { AnswerKey } from "./PredictionPanel";
import { Skeleton, SkLine } from "./Skeletons";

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
  refusal,
  getUsdc,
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
  /** Why this wallet cannot bet at all, said in place of the amount. */
  refusal?: string;
  /** Where a wallet short of USDC gets more (devnet), offered with the refusal. */
  getUsdc?: () => void;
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
      ) : refusal ? (
        <>
          <p className="muted" role="status">
            {refusal}
          </p>
          {getUsdc && (
            <Button size="compact" onClick={getUsdc} aria-haspopup="dialog">
              Get devnet USDC
            </Button>
          )}
        </>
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

/**
 * The list as blocks for as long as the markets are being read: the chips' row, a leading card and two more, each block in the
 * loaded card's own cell, so nothing moves when the markets arrive.
 */
export function MarketsSkeleton() {
  return (
    <section aria-busy="true" aria-label="Loading markets" className="pb-main mk-skeleton">
      <div className="chips-row mk-chips" aria-hidden="true">
        <div className="chips">
          {MARKET_CHIPS.map((c) => (
            <span key={c.id} className={buttonClass({ size: "chip", className: "sk" })}>
              {c.id === "all" ? null : (
                <span className="mk-chip-sk-label">
                  <ChipGlyph chip={c.id} />
                </span>
              )}
              <span className="mk-chip-sk-label">{c.label}</span>
            </span>
          ))}
        </div>
      </div>
      <div className="pb-list">
        {[0, 1, 2].map((i) => (
          <div className={i === 0 ? "mk lead" : "mk"} key={i}>
            <span className="mk-open">
              <Skeleton className="mk-pic" />
              <span className="mk-title">
                <SkLine width={i === 0 ? "88%" : "76%"} />
                <SkLine width={i === 0 ? "62%" : "48%"} />
              </span>
              <span className="mk-meta">
                <SkLine width="40%" />
              </span>
            </span>
            <span className="mk-odds">
              <span className="mk-chance">
                <SkLine width="2.2em" />
              </span>
            </span>
            <span className="mk-sides">
              <span className={buttonClass({ size: "small", className: "sk" })} />
              <span className={buttonClass({ size: "small", className: "sk" })} />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** One of the empty list's coins: the blank enamel art with its side's word engraved by code, as How it works draws them. */
function EmptyCoin({ side }: { side: "yes" | "no" }) {
  return (
    <span className={`mk-empty-coin mk-empty-coin-${side}`}>
      {/* biome-ignore lint/performance/noImgElement: static coin art */}
      <img className="mk-empty-art" src={`/guide/coin-${side}.webp`} alt="" draggable={false} />
      <svg className="mk-empty-art" viewBox="0 0 100 100" aria-hidden="true">
        <text className="mk-empty-word" x="50" y="61" textAnchor="middle">
          {side === "yes" ? "Yes" : "No"}
        </text>
      </svg>
    </span>
  );
}

/** No market is open: the Yes and No coins, one sentence and the main way to the packs, as Your Cards says it has none. */
function NoMarkets() {
  return (
    <div className="cards-empty mk-empty">
      <div className="mk-empty-coins" aria-hidden="true">
        <EmptyCoin side="no" />
        <EmptyCoin side="yes" />
      </div>
      <p className="empty-line" role="status">
        No markets are open right now.
      </p>
      <Button variant="primary" className="empty-cta" href={HOME}>
        Rip a pack
      </Button>
    </div>
  );
}

/** What a chip with no market says; All always has one, since an empty list says so before the chips. */
const NONE_UNDER: Record<Exclude<MarketChip, "all">, string> = {
  closing: "No market closes in the next few hours.",
  sales: "No sales markets right now.",
  packs: "No packs markets right now.",
  new: "No new markets right now.",
};

/**
 * The Predictions page's markets (ticket 98, mockup L2r): filter chips over a feed of market cards, the first one leading. A
 * phone opens a market's bet inside its card when it is tapped; a wide window keeps the list whole and puts the bet in a panel
 * beside it, on the first market until another is chosen. A refresh keeps every card in its place.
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
  refusal,
  getUsdc,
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
  /** Why this wallet cannot bet at all; the markets are still shown. */
  refusal?: string;
  getUsdc?: () => void;
  /** No wallet is connected: the bet's button connects one, and no amount is asked. */
  connect?: () => void;
  onBuy: (pick: PmPick) => void;
}) {
  const wide = useWide();
  // a chip is judged when it is tapped, so the clock never takes a card out of the list the Player is reading
  const [filter, setFilter] = useState<{ chip: MarketChip; at: number }>({ chip: "all", at: now });
  const choose = (chip: MarketChip) => setFilter({ chip, at: now });
  if (!markets) return failed ? <MarketsFailed retry={retry} /> : <MarketsSkeleton />;
  if (markets.length === 0) return <NoMarkets />;
  const { chip } = filter;
  const shown = marketsFor(chip, markets, filter.at);
  const chosen = markets.find((m) => m.market === selection.market) ?? (wide ? shown[0] : undefined);
  const ticket = (m: Market) => (
    <Ticket
      market={m}
      side={selection.market === m.market ? selection.side : undefined}
      now={now}
      balance={balance}
      amount={amount}
      amountArea={amountArea}
      busy={busy}
      disabled={disabled}
      refusal={refusal}
      getUsdc={getUsdc}
      connect={connect}
      onSelect={(side) => onSelect({ tab: "predictions", market: m.market, side })}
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
        <MarketChips chosen={chip} onChoose={choose} />
        {shown.length === 0 && chip !== "all" ? (
          <p className="mk-none-under" role="status">
            {NONE_UNDER[chip]}{" "}
            <Button variant="quiet" size="text" onClick={() => choose("all")}>
              Show all
            </Button>
          </p>
        ) : (
          <ul className="pb-list">
            {shown.map((m, i) => {
              const on = m.market === chosen?.market;
              return (
                <MarketCard
                  key={m.market}
                  market={m}
                  now={now}
                  lead={i === 0}
                  on={on}
                  expanded={wide ? undefined : on}
                  busy={busy}
                  onOpen={() =>
                    onSelect(on && !wide ? { tab: "predictions" } : { tab: "predictions", market: m.market })
                  }
                  onSide={(side) => onSelect({ tab: "predictions", market: m.market, side })}
                >
                  {on && !wide && (
                    <div className="mk-bet">
                      {ticket(m)}
                      <MarketRule market={m} />
                    </div>
                  )}
                </MarketCard>
              );
            })}
          </ul>
        )}
      </div>
      {wide && chosen && (
        <aside className="pb-panel" aria-label="Bet">
          <h3 className="predict-question">{marketDisplay(chosen, now).short}</h3>
          <p className="predict-subline">{closes(chosen, now)}</p>
          {ticket(chosen)}
          <MarketRule market={chosen} />
        </aside>
      )}
    </div>
  );
}

/** The question the market resolves on and its rule, out of the way until asked for. */
function MarketRule({ market }: { market: Market }) {
  return (
    <details className="mk-rule">
      <summary>Show more</summary>
      <p className="mk-question">{market.title}</p>
      <RuleLine market={market} sourceInfo />
    </details>
  );
}
