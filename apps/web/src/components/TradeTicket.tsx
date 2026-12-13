"use client";

import { drawDeadline } from "@kasor/sdk";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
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
  drawLimit,
  formatDeadline,
  formatTimeLeft,
  LEVERAGES,
  type Leverage,
  type Limits,
  type Side,
  summarise,
  tooLittleToBorrow,
} from "@/lib/borrow";
import { BORROWING_UNAVAILABLE } from "@/lib/borrowSession/run";
import { type Capabilities, fetchCapabilities, UNASKED } from "@/lib/capabilities";
import { packOf } from "@/lib/cardData";
import { CHART_LOADING, type ChartLoad, chartAfterRead, chartLoadingFrom } from "@/lib/chartLoad";
import { NETWORK } from "@/lib/config";
import { usePackList } from "@/lib/data/packs";
import { useUsdcBalance } from "@/lib/data/wallet";
import { readEmail } from "@/lib/emailField";
import type { Reveal } from "@/lib/flow";
import { changeText, type Stats, statsChange } from "@/lib/marketStats";
import { DEFAULT_MARKET, MARKET_KEYS } from "@/lib/markets";
import { formatOwed, formatUsdc } from "@/lib/money";
import { offeredSelection, ticketKinds } from "@/lib/offers";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { rippedFrom } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import type { MarketHistory } from "@/lib/pm/history";
import type { Market, Network } from "@/lib/pm/market";
import type { Quote } from "@/lib/predict/client";
import type { PredictChoice } from "@/lib/predict/markets";
import { roundWindow } from "@/lib/predict/question";
import { placeSimulatedBet } from "@/lib/predict/sim";
import { gapSecondsFor } from "@/lib/predict/switches";
import { acceptTerms, minPayoutFor } from "@/lib/predict/terms";
import { betRange, closesIn, contractsAtPrice, eventMode, outcomesOf } from "@/lib/predict/view";
import { type ChartRange, fetchCandles, rangeStart } from "@/lib/priceHistory";
import { simulatedTicketNote } from "@/lib/simulated";
import { lotSize, perpsRange, smallestTrade, smallestTradeWords } from "@/lib/smallestTrade";
import { termsAvailable } from "@/lib/termsText";
import { defaultPerps, defaultPredictions, defaultRip, type TicketSelection } from "@/lib/ticketAddress";
import type { TicketChoice } from "@/lib/ticketChoice";
import { tradeQuote } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { useMarketPrices } from "@/lib/useMarketPrices";
import { usePhoenixAccount } from "@/lib/usePhoenixAccount";
import { BetPayout } from "./BetPayout";
import { Button } from "./Button";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { LimitInfo } from "./LimitInfo";
import { MarketLogo } from "./MarketLogo";
import { Num } from "./Num";
import { PhoenixTradeNote } from "./PhoenixTradeNote";
import { PinnedBar } from "./PinnedBar";
import { PmMarkets } from "./PmMarkets";
import { type FeedState, PredictionList, PredictionOutcomes } from "./PredictionPanel";
import { QuickBets } from "./QuickBets";
import { RipAgainPanel } from "./RipAgainPanel";
import { Segmented } from "./Segmented";
import { SkLine } from "./Skeletons";
import { TicketChart } from "./TicketChart";
import { Tile } from "./Tile";
import { useGlidingText } from "./useGlidingText";
import { useHidden } from "./useHidden";
import { useIndicator } from "./useIndicator";
import { useWallet } from "./WalletContext";

type Tab = TradeSelection["tab"];
export type TradeSelection = Exclude<TicketSelection, { tab: "seat" }>;
const PANEL_OUT_MS = 120;

const DEFAULT_LEVERAGE: Leverage = 3;
const RANGES: ChartRange[] = ["1H", "1D", "1W"];

export function TradeTicket({
  reveal,
  limits,
  busy,
  error,
  cannotBorrow: refused,
  ripAgain = true,
  onBorrow,
  onBack,
  preview,
  pmFixture,
  ripFixture,
  selection,
  onSelect,
  pressedAt,
  onPressUsed,
}: {
  reveal: Reveal;
  limits: Limits;
  busy: boolean;
  error: string | undefined;
  cannotBorrow?: string;
  /** Rip again is offered beside the trades: off where the Card's page leaves it out (`lendingOn`). */
  ripAgain?: boolean;
  onBorrow: (choice: TicketChoice) => void;
  onBack: () => void;
  pmFixture?: { markets: Market[]; now: bigint; network?: Network; history?: MarketHistory };
  /** Rip again's packs and the wallet's USDC, given instead of read. */
  ripFixture?: { packs: Pack[]; walletUsdc: bigint };
  selection?: TradeSelection;
  onSelect?: (selection: TradeSelection) => void;
  /** A bet's amount chosen on the market's own sheet: the Predictions tab places it on arrival. */
  pressedAt?: bigint;
  onPressUsed?: () => void;
  preview?: {
    tab?: Tab;
    feed: FeedState;
    choices: PredictChoice[];
    eventId?: string;
    outcomeKey?: string;
    now?: bigint;
    mainnet?: boolean;
    quote?: Quote | "none";
  };
}) {
  const nameOf = useCardNames([{ card: reveal.card.address, name: reveal.card.name }]);
  const { wallet } = useWallet();
  const phoenix = usePhoenixAccount(wallet?.address, NETWORK === "mainnet");
  const { range: loanRange, binding } = drawLimit(reveal.buyback, limits);
  const [fixtureSelection, setFixtureSelection] = useState<TradeSelection>(
    preview?.tab === "predictions" ? defaultPredictions : preview?.tab === "rip" ? defaultRip : defaultPerps,
  );
  const hidden = useHidden();
  const kinds = ticketKinds(hidden);
  const choice = offeredSelection(selection ?? fixtureSelection, hidden);
  const choose = onSelect ?? setFixtureSelection;
  const chosenTab = choice.tab;
  const [tab, setTabNow] = useState<Tab>(chosenTab);
  const perps = choice.tab === "perps" ? choice : undefined;
  const market = perps?.market ?? DEFAULT_MARKET;
  const [leverage, setLeverage] = useState<Leverage>(DEFAULT_LEVERAGE);
  const { prices, stats } = useMarketPrices();
  const price = prices[market];
  const smallest =
    price === undefined ? undefined : smallestTrade({ market, leverage, price, room: "offered" });
  const rangeFor = (t: Tab) =>
    loanRange
      ? t === "predictions"
        ? preview
          ? betRange(loanRange)
          : loanRange
        : perpsRange(loanRange, smallest)
      : undefined;
  const range = rangeFor(tab);
  const perpsTooSmall = tab === "perps" && loanRange !== undefined && range === undefined;
  const [eventId, setEventId] = useState<string | undefined>(preview?.eventId);
  const [strikeId, setStrikeId] = useState<string>();
  const [outcomeKey, setOutcomeKey] = useState<string | undefined>(preview?.outcomeKey);
  const setTab = (next: Tab) => {
    choose(next === "perps" ? defaultPerps : next === "predictions" ? defaultPredictions : defaultRip);
    setEventId(undefined);
    setOutcomeKey(undefined);
  };
  useEffect(() => {
    if (chosenTab === tab) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => setTabNow(chosenTab), reduce ? 0 : PANEL_OUT_MS);
    return () => clearTimeout(timer);
  }, [chosenTab, tab]);
  const [chartRange, setChartRange] = useState<ChartRange>("1D");
  const [amountText, setAmountText] = useState(() => {
    if (pressedAt !== undefined) return formatAmount(pressedAt);
    const first = rangeFor(tab);
    return first ? formatAmount(quickAmount(first, 0.5)) : "";
  });
  const loanMin = loanRange?.min;
  const loanMax = loanRange?.max;
  const floor = smallest !== undefined && loanMin !== undefined && smallest > loanMin ? smallest : undefined;
  useEffect(() => {
    if (loanMin === undefined || loanMax === undefined) return;
    const loan = { min: loanMin, max: loanMax };
    const r = tab === "predictions" ? (preview ? betRange(loan) : loan) : perpsRange(loan, floor);
    if (!r) return;
    setAmountText((text) => {
      const value = parseAmount(text);
      return value !== undefined && value >= r.min && value <= r.max
        ? text
        : formatAmount(quickAmount(r, 0.5));
    });
  }, [tab, loanMin, loanMax, preview, floor]);
  const typingAmount = useRef(false);
  const amountShown = useGlidingText(amountText, typingAmount);
  const [emailText, setEmailText] = useState("");
  const [capabilities, setCapabilities] = useState<Capabilities>(UNASKED);
  useEffect(() => {
    let cancelled = false;
    if (preview || pmFixture) return;
    fetchCapabilities().then(
      (c) => !cancelled && setCapabilities(c),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [preview, pmFixture]);
  const previewNow = preview?.now ?? pmFixture?.now;
  const [now, setNow] = useState(() => previewNow ?? BigInt(Math.floor(Date.now() / 1000)));
  const [chart, setChart] = useState<ChartLoad>(CHART_LOADING);
  const [switched, setSwitched] = useState(false);
  const marketsRef = useRef<HTMLFieldSetElement>(null);
  const marketRing = useIndicator(marketsRef, ".market-chip.on", [market, tab]);
  // A saved copy of the list is not one to borrow a price from: the sheet waits for this visit's read.
  const packList = usePackList();
  const packs = ripFixture?.packs ?? (packList.saved ? undefined : packList.packs);
  const walletRead = useUsdcBalance(ripFixture ? undefined : wallet?.address, tab === "rip");
  const walletUsdc = ripFixture?.walletUsdc ?? walletRead.balance;
  const pickedPack = choice.tab === "rip" && "pack" in choice ? choice.pack : undefined;

  useEffect(() => {
    if (previewNow !== undefined) return;
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => clearInterval(id);
  }, [previewNow]);

  useEffect(() => {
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

  const cannotBorrow = refused ?? (capabilities.borrowing ? undefined : BORROWING_UNAVAILABLE);
  const canBorrow = cannotBorrow === undefined;
  const typed = parseAmount(amountText);
  const principal = canBorrow && range && typed !== undefined ? clampAmount(typed, range) : undefined;
  const inRange = range !== undefined && typed !== undefined && typed >= range.min && typed <= range.max;
  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const loanDeadline = drawDeadline({ limits, windowEnd, now });
  const summary = useMemo(
    () =>
      principal === undefined
        ? undefined
        : summarise({ principal, buyback: reveal.buyback, leverage, now, windowEnd, limits }),
    [principal, reveal.buyback, leverage, now, windowEnd, limits],
  );
  const quote =
    principal === undefined ? undefined : tradeQuote({ side: "long", leverage, principal, price });
  const quoteShort =
    principal === undefined ? undefined : tradeQuote({ side: "short", leverage, principal, price });
  const emailEntry = capabilities.email ? readEmail(emailText) : ({ kind: "none" } as const);
  const canAct =
    !busy &&
    canBorrow &&
    emailEntry.kind !== "bad" &&
    inRange &&
    summary?.deadline.ok === true &&
    price !== undefined;
  const borrowUpTo = loanRange ? formatUsdc(loanRange.max) : "nothing";

  const choices = preview?.choices ?? [];
  const selected = choices.find((c) => c.eventId === eventId);
  const chosen = selected
    ? outcomesOf(selected, strikeId).find((o) => `${o.marketId}:${o.side}` === outcomeKey)
    : undefined;
  const chosenOption = selected?.options.find((o) => o.marketId === chosen?.marketId);
  const realRoute = preview?.mainnet === true;
  const quoteNow = preview?.quote && preview.quote !== "none" ? preview.quote : undefined;
  const quoting = realRoute && !!chosen && preview?.quote === undefined;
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
    if (quoteNow) {
      const v = quoteNow;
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
    canBorrow &&
    emailEntry.kind !== "bad" &&
    inRange &&
    summary?.deadline.ok === true &&
    selected !== undefined &&
    chosen !== undefined &&
    figures !== undefined &&
    !quoting;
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
      kind: "predict",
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
        kind: "perps",
        principal,
        market,
        side,
        leverage,
        minDeadline: summary.deadline.deadline,
        ...(emailEntry.kind === "ok" ? { email: emailEntry.email } : {}),
      });
    }
  };

  const deadlineInfo = (feeSplit?: ReactNode) => (
    <Info label="the Deadline">
      {feeSplit}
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
    <Button variant="primary" className="place-bet" sweep disabled={!canBet} onClick={placeBet}>
      {canBet && principal !== undefined ? `Place bet · ${formatUsdc(principal)}` : "Place bet"}
    </Button>
  );

  const emailField = capabilities.email ? (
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
  ) : null;

  const amountArea = !canBorrow ? (
    <p className="error" role="alert">
      {cannotBorrow}
    </p>
  ) : perpsTooSmall && loanRange && smallest !== undefined ? (
    <div className="perps-min">
      <p className="perps-min-line">
        <InfoTail
          text={`This Card can borrow up to ${formatUsdc(loanRange.max)}. ${smallestTradeWords({ market, leverage, smallest }).needs}`}
        >
          <Info label="the smallest trade">
            The smallest {market} trade is {lotSize(market)}.{" "}
            {smallestTradeWords({ market, leverage, smallest }).less}
          </Info>
        </InfoTail>
      </p>
      {kinds.includes("predictions") ? (
        <Button
          disabled={busy}
          onClick={() => {
            setSwitched(true);
            setTab("predictions");
          }}
        >
          Bet with Predictions
        </Button>
      ) : null}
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
        {tab === "predictions" ? (
          <QuickBets
            range={range}
            amount={principal}
            busy={busy}
            onPick={(amount) => setAmountText(formatAmount(amount))}
          />
        ) : (
          <div className="quick-picks">
            {(
              [
                ["25%", 0.25],
                ["50%", 0.5],
                ["Max", 1],
              ] as const
            ).map(([label, share]) => (
              <Button
                key={label}
                size="chip"
                className="quick-pick"
                selected={range !== undefined && inRange && chipActive(range, principal, share)}
                disabled={busy || !range || chipBelowMinimum(range, share)}
                onClick={() => range && setAmountText(formatAmount(quickAmount(range, share)))}
              >
                {label}
                {range && chipBelowMinimum(range, share) ? (
                  <span className="quick-min">Min {formatUsdc(range.min)}</span>
                ) : null}
              </Button>
            ))}
          </div>
        )}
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
        <h1 className="ticket-title">Borrow</h1>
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
              <span className="ticket-card-name">{nameOf(reveal.card.address, reveal.card.name)}</span>
              {canBorrow ? <span className="muted">Borrow up to {borrowUpTo}</span> : null}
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
          {kinds.length > 0 ? (
            <Segmented
              label="What to borrow for"
              value={chosenTab}
              onChange={(t) => {
                setSwitched(true);
                setTab(t);
              }}
              disabled={busy}
              options={[
                ...kinds.map((kind) => ({ value: kind, label: KIND_LABEL[kind] })),
                ...(ripAgain ? [{ value: "rip" as const, label: "Rip again" }] : []),
              ]}
            />
          ) : null}

          {tab === "rip" && !ripFixture ? (
            <div className="rip-none">
              <p>Choose a token first. Borrowing for a new Pack is unavailable.</p>
              <Button href="/">Find a token</Button>
            </div>
          ) : tab === "rip" ? (
            <RipAgainPanel
              buyback={reveal.buyback}
              limits={limits}
              packs={packs}
              {...(packs === undefined && (packList.failed || packList.freshFailed)
                ? { packsUnread: packList.retry }
                : {})}
              from={packs && rippedFrom(packs, reveal.packType || packOf(reveal.card.address))}
              walletUsdc={walletUsdc}
              walletUnread={walletUsdc === undefined && walletRead.failed}
              picked={pickedPack}
              onPick={(pack) => choose({ tab: "rip", pack })}
              deadline={loanDeadline.ok ? loanDeadline.deadline : undefined}
              busy={busy}
              cannotBorrow={cannotBorrow}
              noTrade={kinds.length === 0}
              error={error}
              emailField={emailField}
              email={
                emailEntry.kind === "ok" ? emailEntry.email : emailEntry.kind === "bad" ? false : undefined
              }
              onRip={onBorrow}
            />
          ) : (
            <>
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
                          onClick={() => perps && choose({ ...perps, market: m })}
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

              {tab === "perps" || !canBorrow ? amountArea : null}

              {tab === "predictions" && !preview ? (
                choice.tab === "predictions" && (
                  <PmMarkets
                    fixture={pmFixture?.markets}
                    network={pmFixture?.network}
                    historyFixture={pmFixture?.history}
                    now={Number(now)}
                    amountArea={canBorrow ? amountArea : null}
                    busy={busy}
                    deadlineInfo={deadlineInfo}
                    onBackToPerps={() => setTab("perps")}
                    press={
                      pressedAt !== undefined && onPressUsed
                        ? { amount: pressedAt, used: onPressUsed }
                        : undefined
                    }
                    selection={choice}
                    onSelect={choose}
                    amount={principal}
                    deadline={loanDeadline.ok ? loanDeadline.deadline : undefined}
                    fee={summary?.fee}
                    disabled={
                      busy || !canBorrow || !inRange || emailEntry.kind === "bad" || !summary?.deadline.ok
                    }
                    onBuy={(pm) => {
                      if (principal !== undefined && summary?.deadline.ok)
                        onBorrow({
                          kind: "pm",
                          pm,
                          principal,
                          minDeadline: summary.deadline.deadline,
                          ...(emailEntry.kind === "ok" ? { email: emailEntry.email } : {}),
                        });
                    }}
                  />
                )
              ) : tab === "predictions" ? (
                <div className={selected ? "predict-split has-event" : "predict-split"}>
                  <PredictionList
                    gapSeconds={gapSecondsFor(NETWORK === "mainnet" ? "mainnet" : "devnet")}
                    state={preview?.feed ?? "ready"}
                    choices={choices}
                    now={now}
                    selectedId={eventId}
                    disabled={busy}
                    onSelect={selectEvent}
                    onRetry={() => undefined}
                    onBackToPerps={() => setTab("perps")}
                  />
                  <div className="predict-detail">
                    {selected ? (
                      <>
                        <div className="predict-nav">
                          <Button
                            variant="quiet"
                            size="text"
                            className="predict-back"
                            disabled={busy}
                            onClick={() => selectEvent(undefined)}
                          >
                            ‹ All events
                          </Button>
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
                            if (eventMode(selected) === "strikes")
                              setStrikeId(key.slice(0, key.lastIndexOf(":")));
                            setOutcomeKey(key);
                          }}
                        />
                        {chosen && canBorrow ? amountArea : null}
                        <div className="predict-receipt" aria-live="polite">
                          <p
                            className={figures && chosen && !quoting ? "receipt-big" : "receipt-big waiting"}
                          >
                            {quoting ? (
                              <>
                                <span className="visually-hidden" role="status">
                                  Getting the exact figures
                                </span>
                                <SkLine width="10em" />
                              </>
                            ) : figures && chosen ? (
                              <BetPayout
                                label={chosen.label}
                                shares={figures.contracts}
                                payout={figures.payout}
                                minimum={minPayout}
                                requote
                                estimate={figures.fee === null}
                              />
                            ) : (
                              `Pick ${outcomesOf(selected, strikeId)
                                .map((o) => o.label)
                                .join(" or ")}`
                            )}
                          </p>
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
                              {deadlineInfo()}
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
              ) : (
                <>
                  <Segmented
                    label="Leverage"
                    value={String(leverage)}
                    onChange={(v) => setLeverage(Number(v) as Leverage)}
                    disabled={busy}
                    options={LEVERAGES.map((l) => ({ value: String(l), label: `${l}x` }))}
                  />
                  {perpsTooSmall ? null : (
                    <>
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
                          info={deadlineInfo()}
                          wide
                          value={
                            summary?.deadline.ok
                              ? formatDeadline(summary.deadline.deadline)
                              : "Too little time left"
                          }
                          chip={
                            summary?.deadline.ok ? formatTimeLeft(summary.deadline.deadline - now) : undefined
                          }
                        />
                      </div>
                      {NETWORK === "mainnet" ? (
                        <PhoenixTradeNote status={phoenix.status} solPrice={phoenix.solPrice} />
                      ) : principal !== undefined ? (
                        <p className="sim-note">{simulatedTicketNote("trade", formatUsdc(principal))}</p>
                      ) : null}
                    </>
                  )}
                </>
              )}
              {emailField}
              {tab === "predictions" && !preview ? (
                error && (
                  <p className="error" role="alert">
                    {error}
                  </p>
                )
              ) : perpsTooSmall && !error ? null : (
                <PinnedBar className="ticket-bar">
                  {error ? (
                    <p className="error" role="alert">
                      {error}
                    </p>
                  ) : null}
                  {perpsTooSmall ? null : tab === "perps" ? (
                    <div className="ticket-actions">
                      <Segmented
                        label="Trade side"
                        value={perps?.side ?? "long"}
                        onChange={(side) => choose({ tab: "perps", market, side })}
                        disabled={busy}
                        options={[
                          { value: "long", label: "Long" },
                          { value: "short", label: "Short" },
                        ]}
                      />
                      <Button
                        variant={perps?.side === "short" ? "down" : "up"}
                        disabled={!canAct || !perps}
                        onClick={() => perps && start(perps.side)}
                      >
                        Open {perps?.side === "short" ? "short" : "long"}
                      </Button>
                    </div>
                  ) : selected ? (
                    <div className="ticket-actions single">{betButton}</div>
                  ) : choices.length > 0 ? (
                    <p className="predict-note predict-choose">Choose an event</p>
                  ) : null}
                </PinnedBar>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const KIND_LABEL = { perps: "Perps", predictions: "Predictions" } as const;
