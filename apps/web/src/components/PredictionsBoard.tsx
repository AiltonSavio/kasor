"use client";

import { useState } from "react";
import { formatUsdc } from "@/lib/money";
import { MARKET_CHIPS, type MarketChip, marketsFor } from "@/lib/pm/display";
import type { Market } from "@/lib/pm/market";
import { HOME } from "@/lib/routes";
import { Button, buttonClass } from "./Button";
import { ChipGlyph, MarketCard, MarketChips } from "./MarketCard";
import { useMarkets, useSecondTick } from "./PmMarkets";
import { Skeleton, SkLine } from "./Skeletons";

/** The page's title with the wallet's USDC beside it. */
export function PredictionsTitle({ balance }: { balance: bigint | undefined }) {
  return (
    <div className="predictions-head">
      <h1 className="terms-title">Predictions</h1>
      {balance !== undefined && <span className="predictions-balance">{formatUsdc(balance)} USDC</span>}
    </div>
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
 * The Predictions page's markets (ticket 98, mockup L2r): filter chips over a feed of market cards, the first one leading.
 * Each card opens its market's own screen (ticket 99), Yes and No with that side's bet ready. A refresh keeps every card in
 * its place.
 */
export function PredictionsBoard({
  markets,
  failed,
  retry,
  now,
}: {
  /** The markets open now; undefined while they are being read. */
  markets: Market[] | undefined;
  failed: boolean;
  retry: () => void;
  now: number;
}) {
  // a chip is judged when it is tapped, so the clock never takes a card out of the list the Player is reading
  const [filter, setFilter] = useState<{ chip: MarketChip; at: number }>({ chip: "all", at: now });
  const choose = (chip: MarketChip) => setFilter({ chip, at: now });
  if (!markets) return failed ? <MarketsFailed retry={retry} /> : <MarketsSkeleton />;
  if (markets.length === 0) return <NoMarkets />;
  const { chip } = filter;
  const shown = marketsFor(chip, markets, filter.at);
  return (
    <div className="pb">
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
          {shown.map((m, i) => (
            <MarketCard key={m.market} market={m} now={now} lead={i === 0} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The open markets, read and refreshed every few seconds, as the feed; a fixture keeps the markets and time it is given. */
export function MarketFeed({ fixture }: { fixture?: { markets: Market[]; now: number } }) {
  useSecondTick(!fixture);
  const { feed, failed, retry } = useMarkets(fixture?.markets);
  const now = fixture?.now ?? Math.floor(Date.now() / 1000);
  const open = feed?.markets.filter((m) => m.end > now && !m.winner);
  return <PredictionsBoard markets={open} failed={failed} retry={retry} now={now} />;
}
