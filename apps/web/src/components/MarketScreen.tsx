"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { NETWORK } from "@/lib/config";
import { closesCountdown } from "@/lib/pm/bets";
import { type MarketCategory, marketDisplay } from "@/lib/pm/display";
import { type Market, openAt, type PmSide, sidePrice, yesPrice } from "@/lib/pm/market";
import { betWithOwnUsdc } from "@/lib/pm/position";
import { marketPath, PREDICTIONS } from "@/lib/routes";
import { BetSheet } from "./BetSheet";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import { Info } from "./Info";
import { chancePercent, MarketCard, wholeCents } from "./MarketCard";
import { PackFace } from "./PackArt";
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

const CATEGORY_WORD: Record<MarketCategory, string> = { sales: "Sales", packs: "Packs", other: "Market" };
/** The pouches a market's screen is pictured with (mockup M2r): Kasor's own packs under a light. */
const HERO_POUCHES: Record<Exclude<MarketCategory, "other">, number[]> = {
  sales: [25, 50],
  packs: [50, 25, 100],
};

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

/** The market's picture, large: its category's pouches under a light, or the seal for a market no template wrote. */
function MarketHero({ category }: { category: MarketCategory }) {
  if (category === "other")
    return (
      <div className="ms-hero-art" aria-hidden="true">
        {/* biome-ignore lint/performance/noImgElement: the static seal, sized by its container */}
        <img className="ms-seal" src="/brand/kasor-seal-brass.svg" alt="" draggable={false} />
      </div>
    );
  return (
    <div className={`ms-hero-art ms-hero-${category}`} aria-hidden="true">
      {HERO_POUCHES[category].map((price) => (
        <PackFace key={price} className="ms-pouch" src={`/packs/pack-${price}.webp`} price={price} />
      ))}
    </div>
  );
}

/** What a closed market says in place of its chance. */
const resultWords = (winner: number) =>
  winner === 1 ? "Yes won." : winner === 2 ? "No won." : "Closed. The result is on its way.";

/**
 * A market's own screen (ticket 99, mockup M2r): its picture, category and closing time, short title and the Yes chance as
 * the headline, the rule in a sentence with the question and how to check it behind Show more, the wallet's bet on it,
 * other open markets, and Yes and No fixed at the bottom. A closed market names its result and offers no bet.
 */
export function MarketView({
  state,
  now,
  others,
  onSide,
  placed,
  yours,
  retry,
}: {
  state: MarketState;
  now: number;
  /** The open markets, to suggest the others at the end. */
  others: Market[];
  onSide: (side: PmSide) => void;
  /** The signature of a bet just placed here. */
  placed?: string;
  /** The wallet's bet on this market, read from the chain. */
  yours?: React.ReactNode;
  retry?: () => void;
}) {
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
  return (
    <main className="cards-screen market-screen">
      <div className="ms-hero">
        {back}
        <MarketHero category={category} />
      </div>
      <p className="ms-label">
        {CATEGORY_WORD[category]} · {open ? `Closes in ${closesCountdown(market.end, now)}` : "Closed"}
      </p>
      <h1 className="ms-title">{short}</h1>
      {open ? (
        <p className="ms-chance">
          <span className="ms-chance-figure">
            <SweepText>{chancePercent(yes)}</SweepText>
          </span>
          <span className="ms-chance-word">Yes</span>
        </p>
      ) : (
        <p className="ms-result">{resultWords(market.winner)}</p>
      )}
      {placed && (
        <p className="ms-placed" role="status">
          Bet placed <ExplorerLink signature={placed} network={NETWORK} what="bet" />
        </p>
      )}
      <section className="ms-rule" aria-label="How it is decided">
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

/** The screen while its market is read: blocks in the places of the picture, the title and the chance. */
function MarketSkeleton({ back }: { back: React.ReactNode }) {
  return (
    <main className="cards-screen market-screen" aria-busy="true" aria-label="Loading the market">
      <div className="ms-hero">
        {back}
        <div className="ms-hero-art">
          <Skeleton className="ms-hero-sk" />
        </div>
      </div>
      <p className="ms-label">
        <SkLine width="40%" />
      </p>
      <h1 className="ms-title">
        <SkLine width="90%" />
        <SkLine width="60%" />
      </h1>
      <p className="ms-chance">
        <span className="ms-chance-figure">
          <SkLine width="2.4em" />
        </span>
      </p>
    </main>
  );
}

/**
 * The market's screen with its data: the market read every few seconds, the other open markets, the wallet's bet here,
 * and the bet sheet, open on arrival when the address names a side (`?side=yes`, from Yes or No on the list).
 */
export function MarketScreen({ address, side: arrivedWith }: { address: string; side?: PmSide }) {
  const { wallet, openConnect, openAccount, notifyFunded } = useWallet();
  const { balance } = useFunds();
  const { state, retry } = useMarket(address);
  const { feed } = useMarkets();
  useSecondTick(true);
  const now = Math.floor(Date.now() / 1000);
  // the sheet stays mounted once opened, closing in place, so focus goes back to the side that opened it
  const [sheet, setSheet] = useState<{ side: PmSide; open: boolean } | undefined>(
    arrivedWith && { side: arrivedWith, open: true },
  );
  const [placed, setPlaced] = useState<string>();
  // read the wallet's bet here again after a bet that went through or may have
  const [reads, setReads] = useState(0);
  const choose = (next: PmSide | undefined) => {
    setSheet((s) => (next ? { side: next, open: true } : s && { ...s, open: false }));
    // the address keeps the open side, so a reload or a shared link opens the same sheet
    window.history.replaceState(null, "", next ? `${marketPath(address)}?side=${next}` : marketPath(address));
  };
  const market = state.kind === "open" && state.market.end > now ? state.market : undefined;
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
          now={now}
          wallet={wallet !== undefined}
          balance={wallet ? balance : undefined}
          connect={openConnect}
          getUsdc={MAINNET ? undefined : () => openAccount()}
          onBet={async (pick, amount) => {
            if (!wallet) throw new Error("No wallet is connected.");
            const result = await betWithOwnUsdc(wallet, pick, amount);
            if (result.placed || result.maybe) {
              notifyFunded();
              setReads((n) => n + 1);
            }
            return result;
          }}
          onPlaced={(signature) => {
            setPlaced(signature);
            choose(undefined);
          }}
          onClose={() => choose(undefined)}
        />
      )}
    </div>
  );
}
