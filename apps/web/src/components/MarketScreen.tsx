"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { NETWORK } from "@/lib/config";
import { formatUsdc } from "@/lib/money";
import { closesCountdown } from "@/lib/pm/bets";
import { type MarketCategory, marketDisplay } from "@/lib/pm/display";
import type { MarketHistory } from "@/lib/pm/history";
import { type Market, openAt, type PmPick, type PmSide, sidePrice, yesPrice } from "@/lib/pm/market";
import { betWithOwnUsdc } from "@/lib/pm/position";
import { marketPath, PREDICTIONS } from "@/lib/routes";
import { BetSheet } from "./BetSheet";
import { Button } from "./Button";
import { ChanceChart } from "./ChanceChart";
import { ExplorerLink } from "./ExplorerLink";
import { Info } from "./Info";
import { chancePercent, MarketCard, MarketPicture, wholeCents } from "./MarketCard";
import { MarketPanel } from "./MarketPanel";
import { PinnedBar } from "./PinnedBar";
import { useMarkets, useSecondTick } from "./PmMarkets";
import { PmWalletPositions } from "./PmWalletPositions";
import { SiteHeader } from "./SiteHeader";
import { Skeleton, SkLine } from "./Skeletons";
import { SweepText } from "./SweepText";
import { MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

/** What is known of the market a screen shows. */
export type MarketState =
  | { kind: "loading" }
  | { kind: "open"; market: Market }
  | { kind: "closed"; market: Market }
  | { kind: "missing" }
  | { kind: "failed" };

/** Wide enough for the trade panel beside the market. */
const WIDE = "(min-width: 1024px)";

const CATEGORY_WORD: Record<MarketCategory, string> = { sales: "Sales", packs: "Packs", other: "Market" };

/** One market, read from the server and read again every few seconds, so its prices move and its closing is seen. */
export function useMarket(address: string): { state: MarketState; retry: () => void } {
  const [state, setState] = useState<MarketState>({ kind: "loading" });
  const retryNow = useRef<() => void>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      clearTimeout(timer);
      try {
        const res = await fetch(`/api/pm/markets/${encodeURIComponent(address)}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (res.status === 404) {
          if (!controller.signal.aborted) setState({ kind: "missing" });
          return;
        }
        if (!res.ok) throw new Error();
        const body: { market: Market; open: boolean } = await res.json();
        if (!controller.signal.aborted)
          setState({ kind: body.open ? "open" : "closed", market: body.market });
        // a closed market is read again only until its result is known
        if (!controller.signal.aborted && (body.open || !body.market.winner))
          timer = setTimeout(read, 10_000);
      } catch {
        if (controller.signal.aborted) return;
        setState((s) => (s.kind === "open" || s.kind === "closed" ? s : { kind: "failed" }));
        timer = setTimeout(read, 10_000);
      }
    }
    retryNow.current = () => void read();
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [address]);
  return { state, retry: () => retryNow.current?.() };
}

/** What a closed market shows in place of its chance: the side that won, or that its result is still to come. */
const RESULT: Record<number, { words: string; tone: string }> = {
  0: { words: "Awaiting result", tone: "waiting" },
  1: { words: "Yes won", tone: "yes" },
  2: { words: "No won", tone: "no" },
};

/** A wallet's address as the activity shows it: its first and last four characters. */
const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
/** How long ago, in one short figure. */
function ago(seconds: number): string {
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The chart's time ranges: the last hour, six hours, a day, or the whole market. */
const RANGES = [
  { id: "1H", secs: 3600 },
  { id: "6H", secs: 6 * 3600 },
  { id: "1D", secs: 86_400 },
  { id: "All", secs: Number.POSITIVE_INFINITY },
] as const;
type Range = (typeof RANGES)[number]["id"];

/** One market's statistics, activity and price line, read every few seconds while it is open (ticket 100). */
export function useMarketHistory(address: string, open: boolean): MarketHistory | undefined {
  const [history, setHistory] = useState<MarketHistory>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const res = await fetch(`/api/pm/markets/${encodeURIComponent(address)}/history`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error();
        const body: MarketHistory = await res.json();
        if (!controller.signal.aborted) setHistory(body);
      } catch {
        // an unread history leaves its parts out of the screen; the rest of it works
      }
      if (open && !controller.signal.aborted) timer = setTimeout(read, 15_000);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [address, open]);
  return history;
}

/**
 * A market's own screen (ticket 99), laid out as world.xyz lays out an event: its category and closing time; its picture,
 * short title and the Yes chance; the chance over time with the volume and traders under it (ticket 100); the rule with the
 * question and how to check it behind Show more; the wallet's bet on it; recent activity; other open markets. A wide window
 * keeps the trade panel beside it; a phone keeps Yes and No at the bottom. A closed market names its result and offers no
 * bet. The chart, statistics and activity are left out while the history cannot be read.
 */
export function MarketView({
  state,
  now,
  others,
  onSide,
  placed,
  yours,
  retry,
  history,
  panel,
}: {
  state: MarketState;
  now: number;
  /** The open markets, to suggest the others at the end. */
  others: Market[];
  onSide: (side: PmSide) => void;
  /** The signature of a bet just placed here. */
  placed?: string;
  /** The wallet's bet on this market, read from the chain. */
  yours?: ReactNode;
  retry?: () => void;
  /** The market's statistics, activity and price line; undefined while they cannot be read. */
  history?: MarketHistory;
  /** The trade panel shown beside the market on a wide screen. */
  panel?: ReactNode;
}) {
  const [range, setRange] = useState<Range>("All");
  const back = (
    <Link href={PREDICTIONS} className="back-arrow ms-back" aria-label="Back to the markets">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    </Link>
  );
  if (state.kind === "missing" || state.kind === "failed")
    return (
      <main className="cards-screen market-screen">
        {back}
        <div className="ms-missing">
          <p role="status">
            {state.kind === "missing"
              ? "There is no market at this address."
              : "We could not load this market."}
          </p>
          {state.kind === "failed" && retry ? (
            <Button size="compact" onClick={retry}>
              Try again
            </Button>
          ) : (
            <Button href={PREDICTIONS} size="compact">
              See the markets
            </Button>
          )}
        </div>
      </main>
    );
  if (state.kind === "loading") return <MarketSkeleton back={back} />;
  const { market } = state;
  // the screen ticks each second: a market is closed the moment it ends, before the server's next read says so
  const open = state.kind === "open" && market.end > now;
  const { short, category } = marketDisplay(market, now);
  const yes = yesPrice(market, now);
  const rule = market.rule;
  const rest = others.filter((m) => m.market !== market.market);
  const to = open ? now : market.end;
  const first = history?.line[0]?.at ?? market.start;
  const span = to - first;
  const shown = RANGES.filter((r) => r.id === "All" || r.secs < span);
  const chosen = RANGES.find((r) => r.id === range && shown.includes(r)) ?? RANGES[3];
  const from = Math.max(first, to - chosen.secs);
  return (
    <main className="cards-screen market-screen">
      <div className="ms-layout">
        <div className="ms-main">
          <p className="ms-topline">
            {back}
            <span>{CATEGORY_WORD[category]}</span>
            <span>{open ? `Closes in ${closesCountdown(market.end, now)}` : "Closed"}</span>
          </p>
          <div className="ms-head">
            <MarketPicture category={category} className="ms-pic" />
            <h1 className="ms-title">{short}</h1>
            {open ? (
              <p className="ms-chance">
                <span className="ms-chance-figure">
                  <SweepText>{chancePercent(yes)}</SweepText>
                </span>
                <span className="ms-chance-word">chance</span>
              </p>
            ) : (
              <p className={`ms-result ${RESULT[market.winner]?.tone ?? "waiting"}`}>
                {(RESULT[market.winner] ?? RESULT[0])?.words}
              </p>
            )}
          </div>
          {placed && (
            <p className="ms-placed" role="status">
              Bet placed <ExplorerLink signature={placed} network={NETWORK} what="bet" />
            </p>
          )}
          {history && history.line.length > 0 && (
            <section className="ms-chart" aria-label="The chance over time">
              <p className="ms-legend">
                <span className="ms-key yes">
                  Yes {chancePercent(open ? yes : (history.line.at(-1)?.yes ?? yes))}
                </span>
                <span className="ms-key no">
                  No {chancePercent(1 - (open ? yes : (history.line.at(-1)?.yes ?? yes)))}
                </span>
              </p>
              <ChanceChart line={history.line} from={from} to={to} height={260} />
              <div className="ms-chart-foot">
                <p className="ms-stats">
                  {formatUsdc(BigInt(history.volume))} Vol · {plural(history.traders, "trader")} ·{" "}
                  {plural(history.trades24h, "trade")} today
                </p>
                {shown.length > 1 && (
                  <fieldset className="ms-ranges">
                    <legend className="visually-hidden">Time range</legend>
                    {shown.map((r) => (
                      <Button
                        key={r.id}
                        size="chip"
                        variant="quiet"
                        selected={r.id === chosen.id}
                        aria-pressed={r.id === chosen.id}
                        onClick={() => setRange(r.id)}
                      >
                        {r.id}
                      </Button>
                    ))}
                  </fieldset>
                )}
              </div>
            </section>
          )}
          <section className="ms-rule" aria-labelledby="ms-rule-heading">
            <h2 id="ms-rule-heading" className="predict-heading">
              Rules
            </h2>
            {rule && <p className="ms-rule-text">{rule.text}</p>}
            <details className="mk-rule">
              <summary>Show more</summary>
              <p className="mk-question">{market.title}</p>
              {rule && (
                <p className="rule-line">
                  <a className="rule-check" href={rule.verifyUrl} target="_blank" rel="noreferrer">
                    Check it
                  </a>
                  <Info label="where the data comes from">Data from {rule.source}.</Info>
                </p>
              )}
            </details>
          </section>
          {yours}
          {history && history.activity.length > 0 && (
            <section className="ms-activity" aria-labelledby="ms-activity-heading">
              <h2 id="ms-activity-heading" className="predict-heading">
                Activity
              </h2>
              <ul>
                {history.activity.map((t) => (
                  <li key={t.signature} className="ms-trade">
                    {shortAddress(t.trader)} {t.kind === "buy" ? "bought" : "sold"}{" "}
                    <span className={`ms-side ${t.side}`}>{t.side === "yes" ? "Yes" : "No"}</span> ·{" "}
                    {formatUsdc(BigInt(t.usdc))} · {ago(now - t.at)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {rest.length > 0 && (
            <section className="ms-more" aria-labelledby="ms-more-heading">
              <h2 id="ms-more-heading" className="predict-heading">
                More markets
              </h2>
              <ul className="pb-list">
                {rest.map((m) => (
                  <MarketCard key={m.market} market={m} now={now} lead={false} />
                ))}
              </ul>
            </section>
          )}
        </div>
        {open && panel && (
          <aside className="ms-panel" aria-label="Bet">
            {panel}
          </aside>
        )}
        {!open && (
          <aside className="ms-panel" aria-label="Result">
            <ClosedPanel market={market} short={short} category={category} />
          </aside>
        )}
      </div>
      {open && (
        <PinnedBar className="action-bar ms-bar">
          <div className="ms-sides">
            {(["yes", "no"] as const).map((side) => (
              <Button
                key={side}
                variant={side === "yes" ? "up" : "down"}
                aria-haspopup="dialog"
                onClick={() => onSide(side)}
              >
                {side === "yes" ? "Yes" : "No"} {wholeCents(sidePrice(market, side, now))}
              </Button>
            ))}
          </div>
        </PinnedBar>
      )}
    </main>
  );
}

/** The panel beside a closed market: its result, and what a winning bet is paid and where it is claimed. */
function ClosedPanel({
  market,
  short,
  category,
}: {
  market: Market;
  short: string;
  category: MarketCategory;
}) {
  const result = RESULT[market.winner] ?? RESULT[0];
  return (
    <div className="bet-panel closed">
      <div className="bp-market">
        <MarketPicture category={category} className="bp-pic" />
        <span className="bp-title">{short}</span>
      </div>
      <p className={`ms-result ${result?.tone}`}>{result?.words}</p>
      <p className="bp-said">
        {market.winner
          ? `Each ${market.winner === 1 ? "Yes" : "No"} share pays $1. Claim yours under Your bet.`
          : "This market has closed. Each share on the winning side will pay $1."}
      </p>
    </div>
  );
}

/** The screen while its market is read: blocks in the places of the top line, the title, the chance and the chart. */
function MarketSkeleton({ back }: { back: ReactNode }) {
  return (
    <main className="cards-screen market-screen" aria-busy="true" aria-label="Loading the market">
      <div className="ms-layout">
        <div className="ms-main">
          <p className="ms-topline">
            {back}
            <SkLine width="30%" />
          </p>
          <div className="ms-head">
            <Skeleton className="mk-pic ms-pic" />
            <h1 className="ms-title">
              <SkLine width="80%" />
            </h1>
            <p className="ms-chance">
              <span className="ms-chance-figure">
                <SkLine width="2.4em" />
              </span>
            </p>
          </div>
          <Skeleton className="ms-chart-sk" />
        </div>
      </div>
    </main>
  );
}

/**
 * The market's screen with its data: the market read every few seconds, its history, the other open markets, the wallet's
 * bet here, the trade panel on a wide screen and the bet sheet on a phone, open on arrival when the address names a side
 * (`?side=yes`, from Yes or No on the list).
 */
export function MarketScreen({ address, side: arrivedWith }: { address: string; side?: PmSide }) {
  const { wallet, openConnect, openAccount, notifyFunded } = useWallet();
  const { balance } = useFunds();
  const { state, retry } = useMarket(address);
  const { feed } = useMarkets();
  useSecondTick(true);
  const now = Math.floor(Date.now() / 1000);
  const market = state.kind === "open" && state.market.end > now ? state.market : undefined;
  const history = useMarketHistory(address, market !== undefined);
  // the sheet stays mounted once opened, closing in place, so focus goes back to the side that opened it
  const [sheet, setSheet] = useState<{ side: PmSide; open: boolean }>();
  const [panelSide, setPanelSide] = useState<PmSide>(arrivedWith ?? "yes");
  const [placed, setPlaced] = useState<string>();
  // read the wallet's bet here again after a bet that went through or may have
  const [reads, setReads] = useState(0);
  const choose = (next: PmSide | undefined) => {
    setSheet((s) => (next ? { side: next, open: true } : s && { ...s, open: false }));
    // the address keeps the open side, so a reload or a shared link opens the same sheet
    window.history.replaceState(null, "", next ? `${marketPath(address)}?side=${next}` : marketPath(address));
  };
  // a side named in the address opens the phone's sheet; a wide screen chooses it in the panel beside the market
  useEffect(() => {
    if (arrivedWith && !window.matchMedia(WIDE).matches) setSheet({ side: arrivedWith, open: true });
  }, [arrivedWith]);
  const betting = {
    now,
    wallet: wallet !== undefined,
    balance: wallet ? balance : undefined,
    connect: openConnect,
    getUsdc: MAINNET ? undefined : () => openAccount(),
    onBet: async (pick: PmPick, amount: bigint) => {
      if (!wallet) throw new Error("No wallet is connected.");
      const result = await betWithOwnUsdc(wallet, pick, amount);
      if (result.placed || result.maybe) {
        notifyFunded();
        setReads((n) => n + 1);
      }
      return result;
    },
    onPlaced: (signature: string) => {
      setPlaced(signature);
      choose(undefined);
    },
  };
  return (
    <div className="page">
      <SiteHeader />
      <MarketView
        state={state}
        now={now}
        others={feed ? openAt(feed.markets, now) : []}
        onSide={choose}
        placed={placed}
        retry={retry}
        history={history}
        panel={market && <MarketPanel market={market} side={panelSide} onSide={setPanelSide} {...betting} />}
        yours={
          wallet && (
            <PmWalletPositions
              rows
              only={address}
              key={`${wallet.address}:${reads}`}
              owner={wallet.address}
            />
          )
        }
      />
      {market && sheet && (
        <BetSheet
          key={sheet.side}
          open={sheet.open}
          market={market}
          side={sheet.side}
          onClose={() => choose(undefined)}
          {...betting}
        />
      )}
    </div>
  );
}
