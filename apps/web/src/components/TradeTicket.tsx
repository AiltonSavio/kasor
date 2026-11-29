"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  amountAtStep,
  chipActive,
  chipBelowMinimum,
  clampAmount,
  formatAmount,
  parseAmount,
  quickAmount,
  sliderSteps,
  stepOfAmount,
} from "@/lib/amount";
import { becomesOursAt, ruleSentence } from "@/lib/becomesOurs";
import {
  deadlineFor,
  drawLimit,
  formatDeadline,
  formatTimeLeft,
  LEVERAGES,
  type Leverage,
  type Limits,
  PERPS_MIN_COLLATERAL,
  perpsRange,
  type Side,
  summarise,
  tooLittleToBorrow,
} from "@/lib/borrow";
import { BORROWING_UNAVAILABLE } from "@/lib/borrowRun";
import { type Capabilities, fetchCapabilities } from "@/lib/capabilities";
import { niceName } from "@/lib/cardName";
import { CHART_LOADING, type ChartLoad, chartAfterRead, chartLoadingFrom } from "@/lib/chartLoad";
import { NETWORK } from "@/lib/config";
import { readEmail } from "@/lib/emailField";
import type { Reveal } from "@/lib/flow";
import { changeText, type Stats, statsChange } from "@/lib/marketStats";
import { DEFAULT_MARKET, MARKET_KEYS, type MarketKey } from "@/lib/markets";
import { formatOwed, formatUsdc } from "@/lib/money";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { fetchPredictFeed, fetchQuote, type Quote } from "@/lib/predict/client";
import { type LivePrices, watchMarkets, withLivePrices } from "@/lib/predict/livePrices";
import type { PredictChoice } from "@/lib/predict/markets";
import { selectChoices } from "@/lib/predict/markets";
import { paysLine, roundWindow } from "@/lib/predict/question";
import { placeSimulatedBet } from "@/lib/predict/sim";
import { gapSecondsFor, shortSeriesFor } from "@/lib/predict/switches";
import { acceptTerms, minPayoutFor } from "@/lib/predict/terms";
import {
  betRange,
  closesIn,
  contractsAtPrice,
  eventMode,
  outcomesOf,
  MIN_ORDER as PREDICT_MIN_ORDER,
} from "@/lib/predict/view";
import type { BetPick } from "@/lib/predictRun";
import { type ChartRange, fetchCandles, rangeStart } from "@/lib/priceHistory";
import { simulatedTicketNote } from "@/lib/simulated";
import { termsAvailable } from "@/lib/termsText";
import { tradeQuote } from "@/lib/trade";
import { useMarketPrices } from "@/lib/useMarketPrices";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { LimitInfo } from "./LimitInfo";
import { MarketLogo } from "./MarketLogo";
import { Num } from "./Num";
import { PinnedBar } from "./PinnedBar";
import { type FeedState, PredictionList, PredictionOutcomes } from "./PredictionPanel";
import { Segmented } from "./Segmented";
import { SkLine } from "./Skeletons";
import { TicketChart } from "./TicketChart";
import { Tile } from "./Tile";
import { useGlidingText } from "./useGlidingText";
import { useIndicator } from "./useIndicator";

type Tab = "perps" | "predictions";
/** How long the old panel takes to fade out before the new one comes in. */
const PANEL_OUT_MS = 120;

type ChoiceBase = {
  principal: bigint;
  /** The earliest Deadline the ticket showed, in unix seconds: the Draw must not set an earlier one. */
  minDeadline: bigint;
  /** Optional; used once, for a message if the automatic sale fails. */
  email?: string;
};

/** A perp trade: the market, the side and the leverage. */
export type PerpChoice = ChoiceBase & {
  market: MarketKey;
  side: Side;
  leverage: Leverage;
};

/** A bet on a prediction market: the borrowed amount is the amount bet. */
export type PredictionChoice = ChoiceBase & {
  pick: BetPick;
  /** The event's title, kept with the bet. */
  title: string;
};

export type TicketChoice = PerpChoice | PredictionChoice;

const contractsText = (micro: bigint) => {
  const text = (Number(micro) / 1_000_000).toFixed(1).replace(/\.0$/, "");
  return `${text} contracts`;
};

/** Leverage is preselected at 3x; 10x stays the top. */
const DEFAULT_LEVERAGE: Leverage = 3;
const RANGES: ChartRange[] = ["1H", "1D", "1W"];

/**
 * The trade ticket: the Card small with what can be borrowed, Perps or Predictions, the market with its live price and
 * 24-hour change, its chart, the amount, the leverage, what the order will be, and Long and Short as the two actions.
 */
export function TradeTicket({
  reveal,
  limits,
  busy,
  error,
  cannotBorrow: refused,
  onBorrow,
  onBack,
  preview,
}: {
  reveal: Reveal;
  limits: Limits;
  busy: boolean;
  error: string | undefined;
  /** Set when the Attestor said this Card or wallet cannot borrow at all: no amount is offered. */
  cannotBorrow?: string;
  onBorrow: (choice: TicketChoice) => void;
  onBack: () => void;
  /** Dev pages only: fixed data for the Predictions tab, so its states can be seen without the network. */
  preview?: {
    tab?: Tab;
    feed: FeedState;
    choices: PredictChoice[];
    eventId?: string;
    outcomeKey?: string;
    now?: bigint;
    /** Show the real route's step two: a quote from the server, or "none" for the fallback. */
    mainnet?: boolean;
    quote?: Quote | "none";
  };
}) {
  const { range: loanRange, binding } = drawLimit(reveal.buyback, limits);
  // `chosenTab` is the tab the switch shows; `tab` is the panel on screen. A switch first fades the old panel out (120 ms), then
  // the new one fades in, so the two never jump past each other (round 19).
  const [tab, setTabNow] = useState<Tab>(preview?.tab ?? "perps");
  const [chosenTab, setChosenTab] = useState<Tab>(tab);
  const swap = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The amount borrowed is the amount traded or bet, so each tab raises the Loan's lowest to its own smallest: $10 of
  // collateral for a perp, the smallest order for a prediction.
  const rangeFor = (t: Tab) =>
    loanRange ? (t === "predictions" ? betRange(loanRange) : perpsRange(loanRange)) : undefined;
  const range = rangeFor(tab);
  // The Card can borrow, but less than a perp trade needs: the Perps tab says so and points to Predictions.
  const perpsTooSmall = tab === "perps" && loanRange !== undefined && range === undefined;
  const [eventId, setEventId] = useState<string | undefined>(preview?.eventId);
  const [strikeId, setStrikeId] = useState<string>();
  const [outcomeKey, setOutcomeKey] = useState<string | undefined>(preview?.outcomeKey);
  const setTab = useCallback((next: Tab) => {
    clearTimeout(swap.current);
    setChosenTab(next);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    swap.current = setTimeout(
      () => {
        setTabNow(next);
        setEventId(undefined);
        setOutcomeKey(undefined);
      },
      reduce ? 0 : PANEL_OUT_MS,
    );
  }, []);
  useEffect(() => () => clearTimeout(swap.current), []);
  const [feed, setFeed] = useState<{ state: FeedState; events: unknown[] }>({
    state: preview?.feed ?? "loading",
    events: [],
  });
  const [market, setMarket] = useState<MarketKey>(DEFAULT_MARKET);
  const [leverage, setLeverage] = useState<Leverage>(DEFAULT_LEVERAGE);
  const [chartRange, setChartRange] = useState<ChartRange>("1D");
  const [amountText, setAmountText] = useState(() => {
    const first = rangeFor(tab);
    return first ? formatAmount(quickAmount(first, 0.5)) : "";
  });
  // A new tab with its own smallest amount: an amount it cannot take becomes half of what it can (a Card under $10 opens on
  // Perps with no amount, and Predictions then offers one).
  const loanMin = loanRange?.min;
  const loanMax = loanRange?.max;
  useEffect(() => {
    if (loanMin === undefined || loanMax === undefined) return;
    const loan = { min: loanMin, max: loanMax };
    const r = tab === "predictions" ? betRange(loan) : perpsRange(loan);
    if (!r) return;
    setAmountText((text) => {
      const value = parseAmount(text);
      return value !== undefined && value >= r.min && value <= r.max
        ? text
        : formatAmount(quickAmount(r, 0.5));
    });
  }, [tab, loanMin, loanMax]);
  // The digits in the field glide when a chip sets the amount; typing and the slider set them at once.
  const typingAmount = useRef(false);
  const amountShown = useGlidingText(amountText, typingAmount);
  const [emailText, setEmailText] = useState("");
  const [capabilities, setCapabilities] = useState<Capabilities>({ email: false, borrowing: true });
  useEffect(() => {
    let cancelled = false;
    if (preview) return;
    fetchCapabilities().then(
      (c) => !cancelled && setCapabilities(c),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [preview]);
  const [now, setNow] = useState(() => preview?.now ?? BigInt(Math.floor(Date.now() / 1000)));
  const { prices, stats } = useMarketPrices();
  const [chart, setChart] = useState<ChartLoad>(CHART_LOADING);
  // After the first switch between Perps and Predictions, the panel that arrives fades in (see `.panel-anim`).
  const [switched, setSwitched] = useState(false);
  const marketsRef = useRef<HTMLFieldSetElement>(null);
  const marketRing = useIndicator(marketsRef, ".market-chip.on", [market, tab]);

  const previewNow = preview?.now;
  useEffect(() => {
    if (previewNow !== undefined) return;
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => clearInterval(id);
  }, [previewNow]);

  // The Predictions tab's events, read from our own list the first time the tab opens and again on a retry.
  const readFeed = useCallback(() => {
    setFeed((f) => ({ ...f, state: "loading" }));
    fetchPredictFeed().then(
      (body) => setFeed({ state: "ready", events: body.events }),
      () => setFeed({ state: "error", events: [] }),
    );
  }, []);
  // Read as soon as the tab is chosen, while the old panel fades out.
  useEffect(() => {
    if (chosenTab === "predictions" && !preview) readFeed();
  }, [chosenTab, preview, readFeed]);

  // The chosen market's chart for the chosen range, read again each minute.
  useEffect(() => {
    // A new market or range starts loading: "could not be read" is for a read that finished without a chart.
    setChart(chartLoadingFrom);
    let cancelled = false;
    const read = async () => {
      const to = Math.floor(Date.now() / 1000);
      const candles = await fetchCandles(market, rangeStart(chartRange, to), to);
      if (!cancelled) {
        const points = candles.map((c) => ({ time: c.time, price: c.close }));
        setChart((previous) => chartAfterRead(previous, points));
      }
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
  const borrowUpTo = loanRange ? formatUsdc(loanRange.max) : "nothing";

  // The Predictions tab: the events that fit this Loan's Deadline, the chosen event and outcome, and what the amount buys.
  const loanDeadline = deadlineFor(now, windowEnd, limits);
  const loanDeadlineAt = loanDeadline.ok ? loanDeadline.deadline : 0n;
  const choices = useMemo(
    () =>
      preview
        ? preview.choices
        : selectChoices(feed.events, {
            now,
            deadline: loanDeadlineAt,
            gap: gapSecondsFor(NETWORK === "mainnet" ? "mainnet" : "devnet"),
            shortSeries: shortSeriesFor(NETWORK === "mainnet" ? "mainnet" : "devnet"),
          }),
    // the Deadline as a number: `loanDeadline` is a new object on every render and would rebuild the choices each time
    [preview, feed.events, now, loanDeadlineAt],
  );
  const listed = choices.find((c) => c.eventId === eventId);
  // The chosen event's markets are read again while the Player looks at them: the list can be over a minute old, and the
  // price they accept must be the one on screen when they press Place bet.
  const [live, setLive] = useState<LivePrices>({});
  const selected = useMemo(() => (listed ? withLivePrices(listed, live) : undefined), [listed, live]);
  // The markets on screen are the ones read: for a price event, the strike shown (which follows the live prices until the
  // Player picks a strike or an answer, and is then theirs).
  const watched = selected
    ? [...new Set(outcomesOf(selected, strikeId).map((o) => o.marketId))].sort().join(",")
    : "";
  useEffect(() => {
    if (!watched || preview || busy) return;
    return watchMarkets(watched.split(","), (id, market) =>
      setLive((current) => ({
        ...current,
        [id]: { yesPriceUsd: market.yesPriceUsd, noPriceUsd: market.noPriceUsd },
      })),
    );
  }, [watched, preview, busy]);
  const chosen = selected
    ? outcomesOf(selected, strikeId).find((o) => `${o.marketId}:${o.side}` === outcomeKey)
    : undefined;
  const chosenOption = selected?.options.find((o) => o.marketId === chosen?.marketId);
  // The bet's own contracts, payout and fee before the Loan: on mainnet from our server's quote (an order built for a stand-in owner and
  // never signed); without a quote, from the listed price before the fee. In the sandbox from the sandbox's own arithmetic.
  const realRoute = NETWORK === "mainnet" || preview?.mainnet === true;
  const [betQuote, setBetQuote] = useState<{
    key: string;
    state: "loading" | "ready" | "none";
    value?: Quote;
  }>();
  const quoteKey =
    chosen && principal !== undefined && inRange
      ? `${chosen.marketId}:${chosen.side}:${principal}`
      : undefined;
  const previewQuote = preview?.quote;
  // Keyed on the market, side and amount as text: `chosen` is a new object on every render, and an effect that depended on it
  // started over each time it set its own state, so the quote was never asked for and Place bet never became pressable.
  useEffect(() => {
    if (!realRoute || !quoteKey) return;
    if (previewQuote !== undefined) return;
    const [marketId = "", side, amount = "0"] = quoteKey.split(":");
    let cancelled = false;
    setBetQuote({ key: quoteKey, state: "loading" });
    const timer = setTimeout(() => {
      fetchQuote({ marketId, side: side === "no" ? "no" : "yes", amount: BigInt(amount) })
        .then((value) => {
          if (!cancelled) setBetQuote({ key: quoteKey, state: value ? "ready" : "none", value });
        })
        .catch(() => undefined);
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [realRoute, quoteKey, previewQuote]);
  // A fixture's quote is known at once; a real one is read by the effect above.
  const previewState: typeof betQuote =
    previewQuote === undefined || !quoteKey
      ? undefined
      : {
          key: quoteKey,
          state: previewQuote === "none" ? "none" : "ready",
          value: previewQuote === "none" ? undefined : previewQuote,
        };
  const quoteNow = realRoute
    ? (previewState ?? (betQuote?.key === quoteKey ? betQuote : undefined))
    : undefined;
  const quoting =
    realRoute && quoteKey !== undefined && (quoteNow === undefined || quoteNow.state === "loading");
  const figures = (() => {
    if (!chosen || !chosenOption || principal === undefined) return undefined;
    if (!realRoute) {
      try {
        const bet = placeSimulatedBet({ market: chosenOption, side: chosen.side, amount: principal, now });
        return {
          contracts: bet.contractsMicro,
          payout: bet.contractsMicro,
          fee: bet.feeMicro as bigint | null,
        };
      } catch {
        return undefined;
      }
    }
    if (quoteNow?.state === "ready" && quoteNow.value) {
      const v = quoteNow.value;
      return {
        contracts: v.contractsMicro,
        payout: v.payoutUsd,
        fee: v.feeUsd as bigint | null,
      };
    }
    const c = contractsAtPrice(principal, chosen.price);
    return { contracts: c.contractsMicro, payout: c.payoutUsd, fee: null as bigint | null };
  })();
  const canBet =
    !busy &&
    cannotBorrow === undefined &&
    emailEntry.kind !== "bad" &&
    inRange &&
    summary?.deadline.ok === true &&
    selected !== undefined &&
    chosen !== undefined &&
    figures !== undefined &&
    !quoting;
  // The least the bet pays without the Player being asked again; only for terms that carry the bet's own fee.
  const minPayout = figures && figures.fee !== null ? minPayoutFor(figures.payout) : undefined;
  const selectEvent = (id: string | undefined) => {
    setEventId(id);
    setStrikeId(undefined);
    setOutcomeKey(undefined);
  };
  const placeBet = () => {
    if (!canBet || principal === undefined || !selected || !chosen || !chosenOption || !summary?.deadline.ok)
      return;
    onBorrow({
      principal,
      minDeadline: summary.deadline.deadline,
      title: selected.title,
      pick: {
        choice: selected,
        option: chosenOption,
        side: chosen.side,
        amount: principal,
        ...(figures && figures.fee !== null
          ? {
              accepted: acceptTerms({
                priceUsd: chosen.price,
                contractsMicro: figures.contracts,
                payoutUsd: figures.payout,
                feeUsd: figures.fee,
              }),
            }
          : {}),
        outcomeLabel:
          eventMode(selected) === "strikes" ? `${chosen.label} ${chosenOption.label}` : chosen.label,
      },
      ...(emailEntry.kind === "ok" ? { email: emailEntry.email } : {}),
    });
  };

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

  // The Deadline rule and the Terms link, behind the info button on the "Repay by" tile it explains.
  const deadlineInfo = (
    <Info label="the Deadline">
      <span>
        {windowEnd > 0n
          ? ruleSentence({
              sellsFor: formatUsdc(reveal.buyback),
              receiveAfter: summary ? formatOwed(summary.owed) : "the debt",
              becomesOurs: becomesOursAt(windowEnd, now),
            })
          : `At the Deadline the Card is sold back to Collector Crypt for ${formatUsdc(reveal.buyback)} and you receive what is left after ${summary ? formatOwed(summary.owed) : "the debt"}.`}
      </span>
      {NETWORK !== "mainnet" || termsAvailable(TERMS_AVAILABLE_NOW) ? (
        <Link href="/terms" target="_blank">
          Terms
        </Link>
      ) : null}
    </Info>
  );
  const betButton = (
    <button type="button" className="btn primary btn-place" disabled={!canBet} onClick={placeBet}>
      {/* the amount is named only on a button that can be pressed: before a pick there is no amount yet */}
      {canBet && principal !== undefined ? `Place bet · ${formatUsdc(principal)}` : "Place bet"}
    </button>
  );

  // The amount, or why there is none: on Perps under the chart, on Predictions under the answer keys (round 19).
  const amountArea =
    cannotBorrow !== undefined ? (
      <p className="error" role="alert">
        {cannotBorrow}
      </p>
    ) : perpsTooSmall && loanRange ? (
      <div className="perps-min">
        <p className="perps-min-line">
          <InfoTail text={`A trade needs at least ${formatUsdc(PERPS_MIN_COLLATERAL)}`}>
            <Info label="the smallest trade">
              Jupiter Perps opens a position with at least {formatUsdc(PERPS_MIN_COLLATERAL)}. This Card can
              borrow up to {formatUsdc(loanRange.max)}: enough for a prediction, which takes from{" "}
              {formatUsdc(PREDICT_MIN_ORDER)}.
            </Info>
          </InfoTail>
        </p>
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={() => {
            setSwitched(true);
            setTab("predictions");
          }}
        >
          Bet with Predictions
        </button>
      </div>
    ) : (
      <>
        {tab === "predictions" ? <span className="amount-label">Amount</span> : null}
        <div className="amount-row">
          <div className="amount-main">
            <label className="amount-field">
              <span className="visually-hidden">Amount to borrow in dollars</span>
              <span className="amount-sign" aria-hidden="true">
                $
              </span>
              <input
                className="amount-input"
                inputMode="decimal"
                autoComplete="off"
                value={amountShown}
                disabled={busy}
                aria-invalid={!inRange}
                onChange={(e) => {
                  typingAmount.current = true;
                  setAmountText(e.target.value);
                }}
              />
            </label>
            <LimitInfo binding={binding} />
          </div>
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
                disabled={busy || !range || chipBelowMinimum(range, share)}
                onClick={() => range && setAmountText(formatAmount(quickAmount(range, share)))}
              >
                {label}
                {range && chipBelowMinimum(range, share) ? (
                  <span className="quick-min">Min {formatUsdc(range.min)}</span>
                ) : null}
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
            onChange={(e) => {
              typingAmount.current = true;
              setAmountText(formatAmount(amountAtStep(range, Number(e.target.value))));
            }}
          />
        ) : null}
        {!range ? (
          <p className="error">{tooLittleToBorrow(binding, formatUsdc(limits.minDraw))}</p>
        ) : !inRange ? (
          <p className="muted amount-note" role="status">
            Borrow between {formatUsdc(range.min)} and {formatUsdc(range.max)}.
          </p>
        ) : null}
      </>
    );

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
              <CardZoom card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name}>
                <GlowSlab card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name} />
              </CardZoom>
            </div>
            <div className="ticket-card-text">
              <span className="ticket-card-name">{niceName(reveal.card.name)}</span>
              <span className="muted">Borrow up to {borrowUpTo}</span>
            </div>
          </div>
          <div className="ticket-slab">
            <CardZoom card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name}>
              <GlowSlab card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name} />
            </CardZoom>
          </div>
        </div>

        <div
          className={`${switched ? "ticket-controls panel-anim" : "ticket-controls"}${chosenTab !== tab ? " panel-out" : ""}`}
        >
          <Segmented
            label="Kind of market"
            value={chosenTab}
            onChange={(t) => {
              setSwitched(true);
              setTab(t);
            }}
            disabled={busy}
            options={[
              { value: "perps", label: "Perps" },
              { value: "predictions", label: "Predictions" },
            ]}
          />

          {tab === "perps" ? (
            <>
              <fieldset
                ref={marketsRef}
                className={marketRing.box ? "market-chips seg-js" : "market-chips"}
                aria-label="Market"
              >
                {marketRing.box ? (
                  <span
                    className={marketRing.animate ? "market-ring slide" : "market-ring"}
                    style={{
                      transform: `translate(${marketRing.box.x}px, ${marketRing.box.y}px)`,
                      width: marketRing.box.w,
                      height: marketRing.box.h,
                    }}
                    aria-hidden="true"
                  />
                ) : null}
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
                        {prices[m] !== undefined ? (
                          <Num mode="fade" value={formatUsdc(prices[m] as bigint)} />
                        ) : (
                          "…"
                        )}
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
              <TicketChart chart={chart} label={`${market} price, ${chartRange}`} />
            </>
          ) : null}

          {tab === "perps" || cannotBorrow !== undefined ? amountArea : null}

          {tab === "predictions" ? (
            <div className={selected ? "predict-split has-event" : "predict-split"}>
              <PredictionList
                gapSeconds={gapSecondsFor(NETWORK === "mainnet" ? "mainnet" : "devnet")}
                state={preview ? preview.feed : feed.state}
                choices={choices}
                now={now}
                selectedId={eventId}
                disabled={busy}
                onSelect={selectEvent}
                onRetry={readFeed}
                onBackToPerps={() => setTab("perps")}
              />
              <div className="predict-detail">
                {selected ? (
                  <>
                    <div className="predict-nav">
                      <button
                        type="button"
                        className="predict-back"
                        disabled={busy}
                        onClick={() => selectEvent(undefined)}
                      >
                        ‹ All events
                      </button>
                      {roundWindow(selected.title) ? (
                        <span className="predict-window">{roundWindow(selected.title)}</span>
                      ) : null}
                    </div>
                    <PredictionOutcomes
                      choice={selected}
                      strikeId={strikeId}
                      outcomeKey={outcomeKey}
                      closes={closesIn(selected.closeTime, now)}
                      disabled={busy}
                      onStrike={(id) => {
                        setStrikeId(id);
                        setOutcomeKey(undefined);
                      }}
                      onOutcome={(key) => {
                        // the strike an answer was picked on stays the one shown, whatever the prices do next
                        if (eventMode(selected) === "strikes")
                          setStrikeId(key.slice(0, key.lastIndexOf(":")));
                        setOutcomeKey(key);
                      }}
                    />
                    {/* round 19 pick 1: the amount appears once a side is picked (or to say why there is none) */}
                    {chosen || cannotBorrow !== undefined ? amountArea : null}
                    <div className="predict-receipt" aria-live="polite">
                      {chosen && principal !== undefined ? (
                        <p className="receipt-small">You bet {formatUsdc(principal)}</p>
                      ) : null}
                      <p className={figures && chosen && !quoting ? "receipt-big" : "receipt-big waiting"}>
                        {quoting ? (
                          <>
                            <span className="visually-hidden" role="status">
                              Getting the exact figures
                            </span>
                            <SkLine width="10em" />
                          </>
                        ) : figures && chosen ? (
                          <InfoTail
                            text={paysLine(chosen.label, formatUsdc(figures.payout), figures.fee === null)}
                          >
                            <Info label="what the bet buys">
                              About {contractsText(figures.contracts)}
                              {figures.fee === null ? " before the fee" : ""}; each pays $1 if the market
                              settles on {chosen.label}.
                            </Info>
                          </InfoTail>
                        ) : (
                          `Pick ${outcomesOf(selected, strikeId)
                            .map((o) => o.label)
                            .join(" or ")}`
                        )}
                      </p>
                      {minPayout !== undefined && chosen && !quoting ? (
                        <p className="receipt-line receipt-min">
                          <InfoTail text={`At least ${formatUsdc(minPayout)}, or we ask you first`}>
                            <Info label="the least it pays">
                              The price can move before your bet is placed. If it would then pay less than{" "}
                              {formatUsdc(minPayout)}, nothing is placed until you have seen the new terms and
                              agreed.
                            </Info>
                          </InfoTail>
                        </p>
                      ) : null}
                      <p className="receipt-line">
                        <InfoTail
                          text={`${
                            figures && !quoting
                              ? `Fee ${figures.fee != null ? formatUsdc(figures.fee) : "shown before you approve"} · `
                              : ""
                          }${
                            summary?.deadline.ok
                              ? `Repay by ${formatDeadline(summary.deadline.deadline)}`
                              : "Too little time left to repay"
                          }`}
                        >
                          {deadlineInfo}
                        </InfoTail>
                      </p>
                      {!realRoute && chosen && principal !== undefined ? (
                        <p className="sim-note">{simulatedTicketNote("bet", formatUsdc(principal))}</p>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <p className="predict-note predict-pick">Pick an event to bet on.</p>
                )}
              </div>
            </div>
          ) : perpsTooSmall ? null : (
            <>
              <Segmented
                label="Leverage"
                value={String(leverage)}
                onChange={(v) => setLeverage(Number(v) as Leverage)}
                disabled={busy}
                options={LEVERAGES.map((l) => ({ value: String(l), label: `${l}x` }))}
              />

              <div className="stat-row">
                <Tile label="Size" value={summary ? formatUsdc(summary.position) : "—"} />
                <Tile
                  label="Entry price"
                  loading={price === undefined}
                  value={price !== undefined ? formatUsdc(price) : ""}
                />
                <Tile
                  label="Liquidation price"
                  loading={!(quote && quoteShort)}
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
                <Tile label="Fee" value={summary ? formatOwed(summary.fee) : "—"} />
                <Tile
                  label="Repay by"
                  info={deadlineInfo}
                  wide
                  value={
                    summary?.deadline.ok ? formatDeadline(summary.deadline.deadline) : "Too little time left"
                  }
                  chip={summary?.deadline.ok ? formatTimeLeft(summary.deadline.deadline - now) : undefined}
                />
              </div>
              {principal !== undefined ? (
                <p className="sim-note">
                  {simulatedTicketNote("trade", formatUsdc(principal), NETWORK !== "mainnet")}
                </p>
              ) : null}
            </>
          )}
          {capabilities.email ? (
            <div className="email-field">
              <div className="email-head">
                <label className="email-label" htmlFor="ticket-email">
                  Email (optional)
                </label>
                <Info label="the email" id="ticket-email-note">
                  Used for one message if the automatic sale fails, and deleted when the Loan closes.
                </Info>
              </div>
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
            </div>
          ) : null}
          {perpsTooSmall && !error ? null : (
            <PinnedBar className="ticket-bar">
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              {perpsTooSmall ? null : tab === "perps" ? (
                <div className="ticket-actions">
                  <button type="button" className="btn-long" disabled={!canAct} onClick={() => start("long")}>
                    Long
                  </button>
                  <button
                    type="button"
                    className="btn-short"
                    disabled={!canAct}
                    onClick={() => start("short")}
                  >
                    Short
                  </button>
                </div>
              ) : selected ? (
                <div className="ticket-actions single">{betButton}</div>
              ) : choices.length > 0 ? (
                <p className="predict-note predict-choose">Choose an event</p>
              ) : null}
            </PinnedBar>
          )}
        </div>
      </div>
    </div>
  );
}
