"use client";

import { type ReactNode, useState } from "react";
import { MARKET_CHIPS, type MarketChip, marketsFor } from "@/lib/pm/display";
import { type Market, openAt } from "@/lib/pm/market";
import { Button, buttonClass } from "./Button";
import { ChipGlyph, MarketCard, MarketCardSkeleton, MarketChips } from "./MarketCard";
import { NoMarkets } from "./NoMarkets";
import { Segmented } from "./Segmented";
import { useMarkets, useSecondTick } from "./useMarkets";

export type PredictionsView = "markets" | "positions";

/** The Predictions title, and the switch between the markets and the Player's positions (with how many are live). */
export function PredictionsHead({
  view,
  positions,
  onView,
}: {
  view: PredictionsView;
  positions: number | undefined;
  onView: (view: PredictionsView) => void;
}) {
  return (
    <div className="predictions-head">
      <h1 className="terms-title">Predictions</h1>
      <Segmented
        label="Markets or your positions"
        className="predictions-views"
        value={view}
        onChange={onView}
        options={[
          { value: "markets", label: "Markets" },
          {
            value: "positions",
            label: (
              <>
                Positions
                {positions ? <span className="positions-count">{positions}</span> : null}
              </>
            ),
          },
        ]}
      />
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

export function TicketMarketList({ children }: { children?: ReactNode }) {
  const loading = children === undefined;
  return (
    <>
      <h2 className="predict-heading">Choose a market</h2>
      <ul
        className={`pb-list pb-list-one${loading ? " mk-skeleton" : ""}`}
        aria-busy={loading || undefined}
        aria-label={loading ? "Loading markets" : undefined}
      >
        {children ?? (
          <>
            <li aria-hidden="true">
              <MarketCardSkeleton lead />
            </li>
            <li aria-hidden="true">
              <MarketCardSkeleton titleLines={1} />
            </li>
          </>
        )}
      </ul>
    </>
  );
}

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
      <div className="pb-list pb-hero">
        {[0, 1, 2].map((i) => (
          <MarketCardSkeleton key={i} lead={i === 0} />
        ))}
      </div>
    </section>
  );
}

const NONE_UNDER: Record<Exclude<MarketChip, "all">, string> = {
  closing: "No market closes in the next few hours.",
  sales: "No sales markets right now.",
  packs: "No packs markets right now.",
  new: "No new markets right now.",
};

export function PredictionsBoard({
  markets,
  failed,
  retry,
  now,
}: {
  markets: Market[] | undefined;
  failed: boolean;
  retry: () => void;
  now: number;
}) {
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
        <ul className="pb-list pb-hero">
          {shown.map((m, i) => (
            <MarketCard key={m.market} market={m} now={now} lead={i === 0} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function MarketFeed({ fixture }: { fixture?: { markets: Market[]; now: number } }) {
  useSecondTick(!fixture);
  const { feed, failed, retry } = useMarkets(fixture?.markets, { world: true });
  const now = fixture?.now ?? Math.floor(Date.now() / 1000);
  const open = feed && openAt(feed.markets, now);
  return <PredictionsBoard markets={open} failed={failed} retry={retry} now={now} />;
}
