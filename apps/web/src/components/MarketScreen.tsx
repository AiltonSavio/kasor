"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { NETWORK } from "@/lib/config";
import { useMarkets } from "@/lib/data/markets";
import { useUsdcBalance } from "@/lib/data/wallet";
import { formatUsdc } from "@/lib/money";
import { closesCountdown } from "@/lib/pm/bets";
import { type MarketCategory, marketDisplay } from "@/lib/pm/display";
import type { MarketHistory } from "@/lib/pm/history";
import { type Market, openAt, type PmPick, type PmSide, sidePrice, yesPrice } from "@/lib/pm/market";
import { isWorldAddress, SIMULATED_PLACED, worldMarketId } from "@/lib/pm/outside";
import { placeBet } from "@/lib/pm/placeBet";
import { marketPath, PREDICTIONS } from "@/lib/routes";
import { BetSheet } from "./BetSheet";
import { Button } from "./Button";
import { ChanceChart } from "./ChanceChart";
import { ExplorerLink } from "./ExplorerLink";
import { IntentLink } from "./IntentLink";
import { chancePercent, MarketCard, MarketPicture, VenueChip, wholeCents } from "./MarketCard";
import { MarketPanel } from "./MarketPanel";
import { PinnedBar } from "./PinnedBar";
import { PmWalletPositions } from "./PmWalletPositions";
import { SimulatedBets } from "./SimulatedPositionCard";
import { SiteHeader } from "./SiteHeader";
import { Skeleton, SkLine } from "./Skeletons";
import { SweepText } from "./SweepText";
import { useBetFunding } from "./useBetFunding";
import { MAINNET } from "./useFunds";
import { useSecondTick } from "./useSecondTick";
import { useWorldBets } from "./useWorldBets";
import { useWallet } from "./WalletContext";

export type MarketState =
  | { kind: "loading" }
  | { kind: "open"; market: Market }
  | { kind: "closed"; market: Market }
  | { kind: "missing" }
  | { kind: "failed" };

const WIDE = "(min-width: 1024px)";

const CATEGORY_WORD: Record<MarketCategory, string> = {
  sales: "Sales",
  packs: "Packs",
  events: "Events",
  other: "Market",
  world: "World",
};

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

const RESULT: Record<number, { words: string; tone: string }> = {
  0: { words: "Awaiting result", tone: "waiting" },
  1: { words: "Yes won", tone: "yes" },
  2: { words: "No won", tone: "no" },
};

const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
/** A rule's source names its account in full; the "Check it" link is where to read the whole address. */
const shortAddresses = (text: string) => text.replace(/[1-9A-HJ-NP-Za-km-z]{32,44}/g, shortAddress);
function ago(seconds: number): string {
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const RANGES = [
  { id: "1H", secs: 3600 },
  { id: "6H", secs: 6 * 3600 },
  { id: "1D", secs: 86_400 },
  { id: "All", secs: Number.POSITIVE_INFINITY },
] as const;
type Range = (typeof RANGES)[number]["id"];

/** A market's chart, statistics and activity, read again every 15 s while it is open; nothing for no address. */
export function useMarketHistory(address: string | undefined, open: boolean): MarketHistory | undefined {
  const [read, setRead] = useState<{ address: string; history: MarketHistory }>();
  useEffect(() => {
    if (!address) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load(market: string) {
      try {
        const res = await fetch(`/api/pm/markets/${encodeURIComponent(market)}/history`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error();
        const body: MarketHistory = await res.json();
        if (!controller.signal.aborted) setRead({ address: market, history: body });
      } catch {}
      if (open && !controller.signal.aborted) timer = setTimeout(() => load(market), 15_000);
    }
    void load(address);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [address, open]);
  return read && read.address === address ? read.history : undefined;
}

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
  others: Market[];
  onSide: (side: PmSide) => void;
  placed?: string;
  yours?: ReactNode;
  retry?: () => void;
  history?: MarketHistory;
  panel?: ReactNode;
}) {
  const back = (
    <IntentLink href={PREDICTIONS} className="back-arrow ms-back" aria-label="Back to the markets">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    </IntentLink>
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
  const open = state.kind === "open" && market.end > now;
  const { short, category, art } = marketDisplay(market, now);
  const rest = others.filter((m) => m.market !== market.market);
  return (
    <main className="cards-screen market-screen">
      <div className="ms-layout">
        <div className="ms-main">
          <MarketHead market={market} now={now} open={open} back={back} />
          {placed && (
            <p className="ms-placed" role="status">
              {market.outside ? (
                SIMULATED_PLACED
              ) : (
                <>
                  Bet placed <ExplorerLink signature={placed} network={NETWORK} what="bet" />
                </>
              )}
            </p>
          )}
          {history && <MarketChart market={market} now={now} open={open} history={history} />}
          <MarketRules market={market} />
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
              <ul className="pb-list pb-list-one">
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
            <ClosedPanel market={market} short={short} category={category} art={art} />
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

/** The chance of Yes over time, with the volume and a choice of range: the market's screen and the trade ticket share it. */
export function MarketChart({
  market,
  now,
  open,
  history,
  height = 260,
}: {
  market: Market;
  now: number;
  open: boolean;
  history: MarketHistory;
  height?: number;
}) {
  const [range, setRange] = useState<Range>("All");
  if (history.line.length === 0) return null;
  const yes = open ? yesPrice(market, now) : (history.line.at(-1)?.yes ?? yesPrice(market, now));
  const to = open ? now : market.end;
  const first = history.line[0]?.at ?? market.start;
  const shown = RANGES.filter((r) => r.id === "All" || r.secs < to - first);
  const chosen = RANGES.find((r) => r.id === range && shown.includes(r)) ?? RANGES[3];
  const from = Math.max(first, to - chosen.secs);
  return (
    <section className="ms-chart" aria-label="The chance over time">
      <p className="ms-legend">
        <span className="ms-key yes">Yes {chancePercent(yes)}</span>
        <span className="ms-key no">No {chancePercent(1 - yes)}</span>
      </p>
      <ChanceChart line={history.line} from={from} to={to} height={height} />
      <div className="ms-chart-foot">
        <p className="ms-stats">
          {formatUsdc(BigInt(history.volume))} Vol · {plural(history.traders, "trader")} ·{" "}
          {plural(history.trades24h, "trade")} {open ? "today" : "on its last day"}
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
  );
}

/** The market's top: back, category, closing time, picture, title and chance (or result). The market's screen and the trade ticket share it. */
export function MarketHead({
  market,
  now,
  open,
  back,
  heading: Heading = "h1",
}: {
  market: Market;
  now: number;
  open: boolean;
  back: ReactNode;
  heading?: "h1" | "h2";
}) {
  const { short, category, art } = marketDisplay(market, now);
  return (
    <>
      <p className="ms-topline">
        {back}
        {market.outside ? <VenueChip /> : <span>{CATEGORY_WORD[category]}</span>}
        <span>{open ? `Closes in ${closesCountdown(market.end, now)}` : "Closed"}</span>
      </p>
      <div className="ms-head">
        <MarketPicture category={category} art={art} className="ms-pic" />
        <Heading className="ms-title">{short}</Heading>
        {open ? (
          <p className="ms-chance">
            <span className="ms-chance-figure">
              <SweepText>{chancePercent(yesPrice(market, now))}</SweepText>
            </span>
            <span className="ms-chance-word">chance</span>
          </p>
        ) : (
          <p className={`ms-result ${RESULT[market.winner]?.tone ?? "waiting"}`}>
            {(RESULT[market.winner] ?? RESULT[0])?.words}
          </p>
        )}
      </div>
    </>
  );
}

/** The short rule in the body; the full question, "Check it" and the data source behind "Show more". */
export function MarketRules({ market, heading: Heading = "h2" }: { market: Market; heading?: "h2" | "h3" }) {
  const rule = market.rule;
  const id = `ms-rule-heading-${market.market}`;
  return (
    <section className="ms-rule" aria-labelledby={id}>
      <Heading id={id} className="predict-heading">
        Rules
      </Heading>
      {rule && <p className="ms-rule-text">{rule.text}</p>}
      <details className="mk-rule">
        <summary>Show more</summary>
        <p className="mk-question">{market.title}</p>
        {rule && (
          <>
            <p className="muted mk-source">Data from {shortAddresses(rule.source)}.</p>
            <p className="rule-line">
              <a className="rule-check" href={rule.verifyUrl} target="_blank" rel="noreferrer">
                Check it
              </a>
            </p>
          </>
        )}
      </details>
    </section>
  );
}

function ClosedPanel({
  market,
  short,
  category,
  art,
}: {
  market: Market;
  short: string;
  category: MarketCategory;
  art: string;
}) {
  const result = RESULT[market.winner] ?? RESULT[0];
  return (
    <div className="bet-panel closed">
      <div className="bp-market">
        <MarketPicture category={category} art={art} className="bp-pic" />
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

/** Whether the bet panel sits beside the market, where a Card could be chosen without opening the sheet. */
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

export function MarketScreen({ address, side: arrivedWith }: { address: string; side?: PmSide }) {
  const { wallet, openConnect, openAccount, notifyFunded } = useWallet();
  const { balance } = useUsdcBalance(wallet?.address);
  const { state, retry } = useMarket(address);
  const { feed } = useMarkets(undefined, { world: true });
  useSecondTick(true);
  const now = Math.floor(Date.now() / 1000);
  const market = state.kind === "open" && state.market.end > now ? state.market : undefined;
  const world = isWorldAddress(address);
  const history = useMarketHistory(world ? undefined : address, market !== undefined);
  const [sheet, setSheet] = useState<{ side: PmSide; open: boolean }>();
  const [panelSide, setPanelSide] = useState<PmSide>(arrivedWith ?? "yes");
  const [placed, setPlaced] = useState<string>();
  const [reads, setReads] = useState(0);
  const choose = (next: PmSide | undefined) => {
    setSheet((s) => (next ? { side: next, open: true } : s && { ...s, open: false }));
    window.history.replaceState(null, "", next ? `${marketPath(address)}?side=${next}` : marketPath(address));
  };
  useEffect(() => {
    if (arrivedWith && !window.matchMedia(WIDE).matches) setSheet({ side: arrivedWith, open: true });
  }, [arrivedWith]);
  const wide = useWide();
  const { funding, reading: fundingReading } = useBetFunding(
    world ? undefined : market,
    now,
    wide || sheet?.open === true,
  );
  const simulated = useWorldBets(world ? wallet?.address : undefined, reads);
  const betting = {
    now,
    funding,
    fundingReading,
    wallet: wallet !== undefined,
    balance: wallet ? (world ? simulated.playMoney : balance) : undefined,
    connect: openConnect,
    getUsdc: MAINNET || world ? undefined : () => openAccount(),
    onBet: async (pick: PmPick, amount: bigint) => {
      if (!wallet || !market) throw new Error("No wallet is connected.");
      const result = await placeBet({
        market,
        side: pick.side,
        amount,
        now,
        wallet,
        pick,
        own: async (p, a) => (await import("@/lib/pm/orders")).betWithOwnUsdc(wallet, p, a),
      });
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
          wallet &&
          (world ? (
            <SimulatedBets bets={simulated.held.filter((b) => b.marketId === worldMarketId(address))} />
          ) : (
            <PmWalletPositions
              rows
              only={address}
              key={`${wallet.address}:${reads}`}
              owner={wallet.address}
            />
          ))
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
