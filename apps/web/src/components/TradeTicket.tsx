"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  amountAtStep,
  chipActive,
  clampAmount,
  parseAmount,
  quickAmount,
  sliderSteps,
  stepOfAmount,
} from "@/lib/amount";
import { becomesOursAt, ruleSentence } from "@/lib/becomesOurs";
import {
  drawRange,
  formatDeadline,
  formatTimeLeft,
  LEVERAGES,
  type Leverage,
  type Limits,
  type Side,
  summarise,
} from "@/lib/borrow";
import { BORROWING_UNAVAILABLE } from "@/lib/borrowRun";
import { type Capabilities, fetchCapabilities } from "@/lib/capabilities";
import { niceName } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { readEmail } from "@/lib/emailField";
import type { Reveal } from "@/lib/flow";
import { changeText, fetchStats, type Stats, statsChange } from "@/lib/marketStats";
import { DEFAULT_MARKET, MARKET_KEYS, type MarketKey } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { type ChartRange, fetchCandles, rangeStart } from "@/lib/priceHistory";
import { termsAvailable } from "@/lib/termsText";
import { fetchMarketPrice, tradeQuote } from "@/lib/trade";
import { GlowSlab } from "./GlowSlab";
import { MarketLogo } from "./MarketLogo";
import { PinnedBar } from "./PinnedBar";
import { Segmented } from "./Segmented";
import { TicketChart } from "./TicketChart";
import { Tile } from "./Tile";

export type TicketChoice = {
  principal: bigint;
  market: MarketKey;
  side: Side;
  leverage: Leverage;
  /** The earliest Deadline the ticket showed, in unix seconds: the Draw must not set an earlier one. */
  minDeadline: bigint;
  /** Optional; used once, for a message if the automatic sale fails. */
  email?: string;
};

/** Leverage is preselected at 3x; 10x stays the top. */
const DEFAULT_LEVERAGE: Leverage = 3;
const RANGES: ChartRange[] = ["1H", "1D", "1W"];

const dollars = (units: bigint) => {
  const cents = (units + 5_000n) / 10_000n;
  return `${(cents / 100n).toString()}.${(cents % 100n).toString().padStart(2, "0")}`;
};

/**
 * The trade ticket: the Card small with what can be borrowed, Perps or Predictions, the market with its live price and
 * 24-hour change, its chart, the amount, the leverage, what the order will be, and Long and Short as the two actions.
 */
export function TradeTicket({
  reveal,
  limits,
  busy,
  progress,
  error,
  cannotBorrow: refused,
  onBorrow,
  onBack,
}: {
  reveal: Reveal;
  limits: Limits;
  busy: boolean;
  progress: string | undefined;
  error: string | undefined;
  /** Set when the Attestor said this Card or wallet cannot borrow at all: no amount is offered. */
  cannotBorrow?: string;
  onBorrow: (choice: TicketChoice) => void;
  onBack: () => void;
}) {
  const range = drawRange(reveal.buyback, limits);
  const [market, setMarket] = useState<MarketKey>(DEFAULT_MARKET);
  const [leverage, setLeverage] = useState<Leverage>(DEFAULT_LEVERAGE);
  const [chartRange, setChartRange] = useState<ChartRange>("1D");
  const [amountText, setAmountText] = useState(() =>
    range ? dollars(quickAmount(range, 0.5)).replace(/\.00$/, "") : "",
  );
  const [emailText, setEmailText] = useState("");
  const [capabilities, setCapabilities] = useState<Capabilities>({ email: false, borrowing: true });
  useEffect(() => {
    let cancelled = false;
    fetchCapabilities().then((c) => !cancelled && setCapabilities(c));
    return () => {
      cancelled = true;
    };
  }, []);
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  const [prices, setPrices] = useState<Partial<Record<MarketKey, bigint>>>({});
  const [stats, setStats] = useState<Partial<Record<MarketKey, Stats>>>({});
  const [points, setPoints] = useState<{ time: number; price: bigint }[]>([]);

  useEffect(() => {
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => clearInterval(id);
  }, []);

  // Every market's live price and 24-hour change, for the three chips; read again every 15 seconds.
  useEffect(() => {
    let cancelled = false;
    const read = () => {
      for (const m of MARKET_KEYS) {
        fetchMarketPrice(m).then(
          (p) => !cancelled && setPrices((c) => ({ ...c, [m]: p })),
          () => undefined,
        );
        fetchStats(m).then((s) => s && !cancelled && setStats((c) => ({ ...c, [m]: s })));
      }
    };
    read();
    const id = setInterval(read, 15_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  // The chosen market's chart for the chosen range, read again each minute.
  useEffect(() => {
    setPoints([]);
    let cancelled = false;
    const read = async () => {
      const to = Math.floor(Date.now() / 1000);
      const candles = await fetchCandles(market, rangeStart(chartRange, to), to);
      if (!cancelled) setPoints(candles.map((c) => ({ time: c.time, price: c.close })));
    };
    void read();
    const id = setInterval(read, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [market, chartRange]);

  const typed = parseAmount(amountText);
  const principal = range && typed !== undefined ? clampAmount(typed, range) : undefined;
  const inRange = range !== undefined && typed !== undefined && typed >= range.min && typed <= range.max;
  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const summary = useMemo(
    () =>
      principal === undefined
        ? undefined
        : summarise({ principal, buyback: reveal.buyback, leverage, now, windowEnd, limits }),
    [principal, reveal.buyback, leverage, now, windowEnd, limits],
  );
  const price = prices[market];
  const quote =
    principal === undefined ? undefined : tradeQuote({ side: "long", leverage, principal, price });
  const quoteShort =
    principal === undefined ? undefined : tradeQuote({ side: "short", leverage, principal, price });
  // The server says borrowing is off: the sentence replaces the amount and Long and Short stay disabled, before any amount.
  const cannotBorrow = refused ?? (capabilities.borrowing ? undefined : BORROWING_UNAVAILABLE);
  const emailEntry = capabilities.email ? readEmail(emailText) : ({ kind: "none" } as const);
  const canAct =
    !busy &&
    cannotBorrow === undefined &&
    emailEntry.kind !== "bad" &&
    inRange &&
    summary?.deadline.ok === true &&
    price !== undefined;
  const borrowUpTo = range ? formatUsdc(range.max) : "nothing";

  const start = (side: Side) => {
    if (principal !== undefined && canAct && summary?.deadline.ok) {
      onBorrow({
        principal,
        market,
        side,
        leverage,
        minDeadline: summary.deadline.deadline,
        ...(emailEntry.kind === "ok" ? { email: emailEntry.email } : {}),
      });
    }
  };

  return (
    <div className="ticket">
      <div className="ticket-top">
        <button
          type="button"
          className="back-arrow"
          onClick={onBack}
          disabled={busy}
          aria-label="Back to the Card"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </button>
        <h1 className="ticket-title">Trade</h1>
      </div>
      <div className="ticket-grid">
        <div className="ticket-card">
          <div className="ticket-card-strip">
            <div className="ticket-thumb">
              <GlowSlab url={reveal.card.imageUrl} name={reveal.card.name} />
            </div>
            <div className="ticket-card-text">
              <span className="ticket-card-name">{niceName(reveal.card.name)}</span>
              <span className="muted">Borrow up to {borrowUpTo}</span>
            </div>
          </div>
          <div className="ticket-slab">
            <GlowSlab url={reveal.card.imageUrl} name={reveal.card.name} />
          </div>
        </div>

        <div className="ticket-controls">
          <Segmented
            label="Kind of market"
            value="perps"
            onChange={() => undefined}
            options={[
              { value: "perps", label: "Perps" },
              { value: "predictions", label: "Predictions", disabled: true, note: "Soon" },
            ]}
          />

          <fieldset className="market-chips" aria-label="Market">
            {MARKET_KEYS.map((m) => {
              const change = stats[m] ? statsChange(stats[m] as Stats) : undefined;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={m === market}
                  className={m === market ? "market-chip on" : "market-chip"}
                  disabled={busy}
                  onClick={() => setMarket(m)}
                >
                  <span className="market-name">
                    <MarketLogo market={m} size={22} />
                    {m}
                  </span>
                  <span className="market-price">
                    {prices[m] !== undefined ? formatUsdc(prices[m] as bigint) : "…"}
                  </span>
                  {change !== undefined ? (
                    <span className={`market-change tone-${change < 0 ? "loss" : "profit"}`}>
                      {changeText(change)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </fieldset>

          <Segmented
            label="Chart range"
            value={chartRange}
            onChange={setChartRange}
            className="range-seg"
            options={RANGES.map((r) => ({ value: r, label: r }))}
          />
          <TicketChart points={points} label={`${market} price, ${chartRange}`} />

          {cannotBorrow !== undefined ? (
            <p className="error" role="alert">
              {cannotBorrow}
            </p>
          ) : (
            <>
              <div className="amount-row">
                <label className="amount-field">
                  <span className="visually-hidden">Amount to borrow in dollars</span>
                  <span className="amount-sign" aria-hidden="true">
                    $
                  </span>
                  <input
                    className="amount-input"
                    inputMode="decimal"
                    autoComplete="off"
                    value={amountText}
                    disabled={busy}
                    aria-invalid={!inRange}
                    onChange={(e) => setAmountText(e.target.value)}
                  />
                </label>
                <div className="quick-picks">
                  {(
                    [
                      ["25%", 0.25],
                      ["50%", 0.5],
                      ["Max", 1],
                    ] as const
                  ).map(([label, share]) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={range !== undefined && inRange && chipActive(range, principal, share)}
                      className={
                        range !== undefined && inRange && chipActive(range, principal, share)
                          ? "quick-pick on"
                          : "quick-pick"
                      }
                      disabled={busy || !range}
                      onClick={() =>
                        range && setAmountText(dollars(quickAmount(range, share)).replace(/\.00$/, ""))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {range ? (
                <input
                  type="range"
                  className="amount-slider"
                  aria-label="Amount to borrow"
                  min={0}
                  max={sliderSteps(range)}
                  step={1}
                  value={principal !== undefined ? stepOfAmount(range, principal) : 0}
                  disabled={busy}
                  style={{
                    ["--fill" as string]: `${(principal !== undefined ? (stepOfAmount(range, principal) / sliderSteps(range)) * 100 : 0).toFixed(2)}%`,
                  }}
                  onChange={(e) =>
                    setAmountText(dollars(amountAtStep(range, Number(e.target.value))).replace(/\.00$/, ""))
                  }
                />
              ) : null}
              {!range ? (
                <p className="error">
                  This Card is too small to borrow against: the smallest amount to borrow is{" "}
                  {formatUsdc(limits.minDraw)}.
                </p>
              ) : !inRange ? (
                <p className="muted amount-note" role="status">
                  Borrow between {formatUsdc(range.min)} and {formatUsdc(range.max)}.
                </p>
              ) : null}
            </>
          )}

          <Segmented
            label="Leverage"
            value={String(leverage)}
            onChange={(v) => setLeverage(Number(v) as Leverage)}
            disabled={busy}
            options={LEVERAGES.map((l) => ({ value: String(l), label: `${l}x` }))}
          />

          <div className="stat-row">
            <Tile label="Size" value={summary ? formatUsdc(summary.position) : "—"} />
            <Tile label="Entry price" value={price !== undefined ? formatUsdc(price) : "…"} />
            <Tile
              label="Liquidation price"
              value={
                quote && quoteShort ? (
                  <span className="liq-pair">
                    <span>Long {formatUsdc(quote.liquidation)}</span>
                    <span>Short {formatUsdc(quoteShort.liquidation)}</span>
                  </span>
                ) : (
                  "—"
                )
              }
            />
            <Tile label="Fee" value={summary ? formatUsdc(summary.fee) : "—"} />
            <Tile
              label="Repay by"
              wide
              value={
                summary?.deadline.ok ? formatDeadline(summary.deadline.deadline) : "Too little time left"
              }
              chip={summary?.deadline.ok ? formatTimeLeft(summary.deadline.deadline - now) : undefined}
            />
          </div>
          <p className="ticket-line-text">
            {windowEnd > 0n
              ? ruleSentence({
                  sellsFor: formatUsdc(reveal.buyback),
                  receiveAfter: summary ? formatUsdc(summary.owed) : "the debt",
                  becomesOurs: becomesOursAt(windowEnd, now),
                })
              : `At the Deadline the Card is sold back to Collector Crypt for ${formatUsdc(reveal.buyback)} and you receive what is left after ${summary ? formatUsdc(summary.owed) : "the debt"}.`}{" "}
            {NETWORK !== "mainnet" || termsAvailable(TERMS_AVAILABLE_NOW) ? (
              <Link href="/terms" target="_blank">
                Terms
              </Link>
            ) : null}
          </p>
          {capabilities.email ? (
            <div className="email-field">
              <label className="email-label" htmlFor="ticket-email">
                Email (optional)
              </label>
              <input
                id="ticket-email"
                className="email-input"
                type="email"
                inputMode="email"
                autoComplete="off"
                spellCheck={false}
                placeholder="you@example.com"
                value={emailText}
                disabled={busy}
                aria-invalid={emailEntry.kind === "bad"}
                aria-describedby="ticket-email-note"
                onChange={(e) => setEmailText(e.target.value)}
              />
              <p id="ticket-email-note" className="muted email-note">
                Used for one message if the automatic sale fails, and deleted when the Loan closes.
              </p>
            </div>
          ) : null}
          <PinnedBar className="ticket-bar">
            {progress ? (
              <p className="progress" aria-live="polite">
                {progress}
              </p>
            ) : null}
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="ticket-actions">
              <button type="button" className="btn-long" disabled={!canAct} onClick={() => start("long")}>
                Long
              </button>
              <button type="button" className="btn-short" disabled={!canAct} onClick={() => start("short")}>
                Short
              </button>
            </div>
          </PinnedBar>
        </div>
      </div>
    </div>
  );
}
