"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import { formatExact, formatOwed, formatUsdc } from "@/lib/money";
import { closesCountdown, offeredOnLoan } from "@/lib/pm/bets";
import { type Market, marketQuote, type Network, type PmPick, yesPrice } from "@/lib/pm/market";
import { gapWords, pmGapSecondsFor } from "@/lib/predict/switches";
import { defaultPredictions, type TicketSelection } from "@/lib/ticketAddress";
import { BetPayout } from "./BetPayout";
import { Button } from "./Button";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { PinnedBar } from "./PinnedBar";
import { AnswerKey, MarketRow } from "./PredictionPanel";
import { SkLine } from "./Skeletons";

type Selection = Extract<TicketSelection, { tab: "predictions" }>;
type Feed = { markets: Market[]; closed?: string[] };
const label = { yes: "Yes", no: "No" };
const cents = (price: number) => `${(price * 100).toFixed(1)}¢`;

/** The rule a market resolves by, under its title: one sentence and a link anyone can open to check it. */
export function RuleLine({
  market,
  withSource,
  sourceInfo,
}: {
  market: Market;
  withSource?: boolean;
  /** Put the data source behind an info button after the link instead of in the sentence. */
  sourceInfo?: boolean;
}) {
  const rule = market.rule;
  if (!rule) return null;
  return (
    <p className="rule-line">
      <span className="rule-text">{rule.text}</span>{" "}
      {withSource && <span className="rule-source">Data from {rule.source}. </span>}
      <a className="rule-check" href={rule.verifyUrl} target="_blank" rel="noreferrer">
        Check it
      </a>
      {sourceInfo && <Info label="where the data comes from">Data from {rule.source}.</Info>}
    </p>
  );
}

/** Re-renders each second so a countdown moves; a fixture keeps the time it was given. */
export function useSecondTick(live: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [live]);
}

export function useMarkets(fixture?: Market[]) {
  const [feed, setFeed] = useState<Feed>();
  const [failed, setFailed] = useState(false);
  const retryNow = useRef<() => void>(undefined);
  useEffect(() => {
    if (fixture) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    async function refresh() {
      if (reading) return;
      reading = true;
      clearTimeout(timer);
      try {
        const res = await fetch("/api/pm/markets", { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data: Feed = await res.json();
        if (!controller.signal.aborted) {
          setFeed(data);
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        reading = false;
        if (!controller.signal.aborted) timer = setTimeout(refresh, 10_000);
      }
    }
    retryNow.current = () => {
      void refresh();
    };
    void refresh();
    return () => {
      retryNow.current = undefined;
      controller.abort();
      clearTimeout(timer);
    };
  }, [fixture]);
  return {
    feed: fixture ? { markets: fixture } : feed,
    failed,
    retry: () => retryNow.current?.(),
  };
}

export function PmMarkets({
  selection,
  onSelect,
  amount,
  amountArea,
  now: ticketTime,
  deadline,
  fee,
  deadlineInfo,
  busy,
  disabled,
  onBuy,
  onBackToPerps,
  fixture,
  network = NETWORK,
}: {
  selection: Selection;
  onSelect: (next: Selection) => void;
  amount?: bigint;
  amountArea: ReactNode;
  now: number;
  deadline?: bigint;
  fee?: bigint;
  deadlineInfo: (split?: ReactNode) => ReactNode;
  busy: boolean;
  disabled: boolean;
  onBuy: (pick: PmPick) => void;
  /** The Borrow ticket's way back to Perps; the wallet's own bets have no Perps to go back to. */
  onBackToPerps?: () => void;
  fixture?: Market[];
  network?: Network;
}) {
  const marketTime = () => (fixture ? ticketTime : Math.floor(Date.now() / 1000));
  useSecondTick(!fixture);
  const now = marketTime();
  const { feed, failed, retry } = useMarkets(fixture);
  const [closedNotice, setClosedNotice] = useState(false);
  const open = feed?.markets.filter((m) => m.end > now && !m.winner);
  const markets = open?.filter((m) => offeredOnLoan(m, deadline, network));
  const held = !!open && !!markets && open.length > markets.length;
  const { market: selected, side } = selection;
  const market = markets?.find((m) => m.market === selected);
  const missing = !!markets && !!selected && !market;
  const lastMarket = useRef<string>(undefined);
  const closed =
    missing &&
    (lastMarket.current === selected ||
      feed?.closed?.includes(selected) ||
      feed?.markets.some((m) => m.market === selected)) &&
    !open?.some((m) => m.market === selected);
  useEffect(() => {
    if (market) lastMarket.current = market.market;
    if (missing && !busy) {
      setClosedNotice(!!closed);
      onSelect(defaultPredictions);
    }
  }, [market, missing, closed, busy, onSelect]);

  const error = failed && (
    <div className="predict-list">
      <p role="alert">
        {feed ? "We could not refresh the market prices." : "We could not load the markets."}
      </p>
      <Button size="small" onClick={retry}>
        Try again
      </Button>
    </div>
  );
  if (!feed && failed) return error;
  if (!feed)
    return (
      <section aria-busy="true" aria-label="Loading markets" className="predict-list">
        <h2 className="predict-heading">
          <span className="visually-hidden">Loading markets</span>
          <SkLine width="8em" />
        </h2>
        <ul className="predict-rows" aria-hidden="true">
          {["78%", "64%", "85%"].map((width) => (
            <li className="predict-row" key={width}>
              <div className="predict-row-main">
                <SkLine width={width} />
                <SkLine width="45%" />
              </div>
            </li>
          ))}
        </ul>
      </section>
    );
  if (!market)
    return (
      <div className="predict-list">
        {error}
        {(closed || closedNotice) && <p role="status">Your selected market has closed.</p>}
        {markets?.length ? (
          <>
            <h2 className="predict-heading">Choose a market</h2>
            <ul className="predict-rows">
              {markets.map((m) => (
                <MarketRow
                  key={m.market}
                  title={m.title}
                  footer={<RuleLine market={m} />}
                  disabled={busy}
                  onSelect={() => {
                    setClosedNotice(false);
                    onSelect({ tab: "predictions", market: m.market });
                  }}
                >
                  <span className="predict-row-meta">
                    <span className="predict-chip">
                      Closes in {closesCountdown(m.end, now)} · {formatDeadline(BigInt(m.end))}
                    </span>
                    <span className="predict-price tone-profit">Yes {cents(yesPrice(m, now))}</span>
                    <span className="predict-price">No {cents(1 - yesPrice(m, now))}</span>
                  </span>
                </MarketRow>
              ))}
            </ul>
          </>
        ) : held ? (
          <>
            <p role="status">
              No market closes at least {gapWords(pmGapSecondsFor(network))} before this Loan's Deadline.
            </p>
            {onBackToPerps && (
              <Button size="small" onClick={onBackToPerps}>
                Back to Perps
              </Button>
            )}
          </>
        ) : (
          <>
            <p>No markets are open.</p>
            {onBackToPerps && (
              <Button size="small" onClick={onBackToPerps}>
                Back to Perps
              </Button>
            )}
          </>
        )}
      </div>
    );
  const yes = yesPrice(market, now);
  const terms = (() => {
    if (side && amount !== undefined) {
      try {
        return marketQuote(market, side, Number(amount), now);
      } catch {
        return undefined;
      }
    }
  })();
  return (
    <section className="predict-detail pm-markets" aria-label="Predictions">
      {!side && error}
      <div className="predict-nav">
        <Button
          variant="quiet"
          size="text"
          className="predict-back"
          disabled={busy}
          onClick={() => onSelect(defaultPredictions)}
        >
          ‹ All markets
        </Button>
      </div>
      <div className="predict-outcomes">
        <h2 className="predict-question">{market.title}</h2>
        <p className="predict-subline">
          Closes in {closesCountdown(market.end, now)} · {formatDeadline(BigInt(market.end))}
        </p>
        <RuleLine market={market} withSource />
        <fieldset className="answer-keys" aria-label="Your answer">
          {(["yes", "no"] as const).map((s) => (
            <AnswerKey
              key={s}
              label={label[s]}
              price={cents(s === "yes" ? yes : 1 - yes)}
              on={side === s}
              disabled={busy}
              onClick={() => onSelect({ ...selection, side: s })}
            />
          ))}
        </fieldset>
      </div>
      {side && (
        <>
          {amountArea}
          <div className="predict-receipt" aria-live="polite">
            {terms ? (
              <p className="receipt-big">
                <BetPayout
                  label={label[side]}
                  payout={BigInt(terms.payout)}
                  minimum={BigInt(terms.minimum)}
                />
              </p>
            ) : (
              amount !== undefined && <p role="status">A payout is unavailable for this amount.</p>
            )}
            {deadline !== undefined && (
              <p className="receipt-line">
                <InfoTail
                  text={`${terms && fee !== undefined ? `Fee ${formatOwed(BigInt(terms.fee) + fee)} · ` : ""}Repay by ${formatDeadline(deadline)}`}
                >
                  {deadlineInfo(
                    terms && fee !== undefined && (
                      <span>
                        The swap fee of {formatExact(BigInt(terms.fee))} comes out of the bet. The borrow fee
                        of {formatExact(fee)} is added to your Loan.{" "}
                      </span>
                    ),
                  )}
                </InfoTail>
              </p>
            )}
            {deadline !== undefined && BigInt(market.end) > deadline && (
              <p className="receipt-line">Your Loan is due before this market closes.</p>
            )}
          </div>
          <PinnedBar className="ticket-bar">
            {error}
            <div className="ticket-actions single">
              <Button
                variant="primary"
                className="place-bet"
                sweep
                disabled={disabled || failed || !terms}
                onClick={() => {
                  if (market.end <= marketTime()) {
                    setClosedNotice(true);
                    onSelect(defaultPredictions);
                    return;
                  }
                  if (terms)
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
            </div>
          </PinnedBar>
        </>
      )}
    </section>
  );
}
