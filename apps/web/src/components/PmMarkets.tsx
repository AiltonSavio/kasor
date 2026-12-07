"use client";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import { useMarketHistory, useMarkets } from "@/lib/data/markets";
import { formatOwed, formatUsdc } from "@/lib/money";
import { offeredOnLoan } from "@/lib/pm/bets";
import type { MarketHistory } from "@/lib/pm/history";
import { type Market, marketQuote, type Network, type PmPick, sidePrice } from "@/lib/pm/market";
import { gapWords, pmGapSecondsFor } from "@/lib/predict/switches";
import { defaultPredictions, type TicketSelection } from "@/lib/ticketAddress";
import { BetPayout } from "./BetPayout";
import { Button } from "./Button";
import { InfoTail } from "./InfoTail";
import { MarketCard, wholeCents } from "./MarketCard";
import { TicketMarketList } from "./MarketListSkeleton";
import { MarketChart, MarketHead, MarketRules } from "./MarketScreen";
import { NoMarkets } from "./NoMarkets";
import { PinnedBar } from "./PinnedBar";
import { useSecondTick } from "./useSecondTick";

type Selection = Extract<TicketSelection, { tab: "predictions" }>;
const label = { yes: "Yes", no: "No" };

/** The trade ticket's Predictions tab: the Predictions screen's market cards, then the chosen market as its screen draws it. */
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
  historyFixture,
  network = NETWORK,
  press,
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
  onBackToPerps?: () => void;
  fixture?: Market[];
  historyFixture?: MarketHistory;
  network?: Network;
  /**
   * A bet chosen on the market's own sheet, to be placed with a Loan from this Card: the ticket presses Place bet
   * once this market, side and amount are on it, or hands the Player the ticket as it is if something stops it.
   */
  press?: { amount: bigint; used: () => void };
}) {
  const marketTime = () => (fixture ? ticketTime : Math.floor(Date.now() / 1000));
  useSecondTick(!fixture);
  const now = marketTime();
  // A bet is quoted from this list: one saved on the last visit is waited past.
  const list = useMarkets(fixture);
  const { failed, retry } = list;
  const feed = list.saved ? undefined : list.feed;
  const liveHistory = useMarketHistory(fixture ? undefined : selection.market, true);
  const history = historyFixture ?? liveHistory;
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

  const terms = (() => {
    if (market && side && amount !== undefined) {
      try {
        return marketQuote(market, side, Number(amount), now);
      } catch {
        return undefined;
      }
    }
  })();
  const placeBet = () => {
    if (!market || !side || !terms) return;
    if (market.end <= marketTime()) {
      setClosedNotice(true);
      onSelect(defaultPredictions);
      return;
    }
    onBuy({ market: market.market, side, minimum: terms.minimum, title: market.title, end: market.end });
  };
  const pressed = useRef(false);
  const settlePress = useEffectEvent((place: boolean) => {
    pressed.current = true;
    press?.used();
    if (place) placeBet();
  });
  useEffect(() => {
    if (!press || pressed.current || !markets) return;
    if (!market || !side) {
      if (!selected || missing) settlePress(false);
      return;
    }
    if (busy) return;
    settlePress(!disabled && !failed && !!terms && amount === press.amount);
  }, [press, markets, market, side, selected, missing, busy, disabled, failed, terms, amount]);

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
  if (!market)
    return (
      <div className="predict-list pm-markets-list">
        {error}
        {(closed || closedNotice) && <p role="status">Your selected market has closed.</p>}
        {!feed || markets?.length ? (
          <TicketMarketList>
            {markets?.map((m, i) => (
              <MarketCard
                key={m.market}
                market={m}
                now={now}
                lead={i === 0}
                disabled={busy}
                onOpen={(side) => {
                  setClosedNotice(false);
                  onSelect({ tab: "predictions", market: m.market, ...(side ? { side } : {}) });
                }}
              />
            ))}
          </TicketMarketList>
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
          <NoMarkets />
        )}
      </div>
    );
  return (
    <section className="predict-detail pm-markets" aria-label="Predictions">
      {!side && error}
      <MarketHead
        market={market}
        now={now}
        open
        heading="h2"
        back={
          <button
            type="button"
            className="back-arrow ms-back"
            disabled={busy}
            aria-label="All markets"
            onClick={() => onSelect(defaultPredictions)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </button>
        }
      />
      {history && <MarketChart market={market} now={now} open history={history} height={180} />}
      <fieldset className="bp-sides pm-sides">
        <legend className="visually-hidden">Your answer</legend>
        {(["yes", "no"] as const).map((s) => (
          <Button
            key={s}
            size="compact"
            variant={s === side ? (s === "yes" ? "up" : "down") : "secondary"}
            aria-pressed={s === side}
            disabled={busy}
            onClick={() => onSelect({ ...selection, side: s })}
          >
            {label[s]} {wholeCents(sidePrice(market, s, now))}
          </Button>
        ))}
      </fieldset>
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
                        Swap fee {formatOwed(BigInt(terms.fee))}, from the bet. Borrow fee {formatOwed(fee)},
                        added to your Loan.{" "}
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
                onClick={placeBet}
              >
                {amount !== undefined ? `Place bet · ${formatUsdc(amount)}` : "Place bet"}
              </Button>
            </div>
          </PinnedBar>
        </>
      )}
      <MarketRules market={market} heading="h3" />
    </section>
  );
}
