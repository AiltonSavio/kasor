"use client";

import { HOME_MARKETS_WIDE, homeMarkets } from "@/lib/pm/homeMarkets";
import { PREDICTIONS } from "@/lib/routes";
import { Button } from "./Button";
import { MarketCard, MarketCardSkeleton } from "./MarketCard";
import { useMarkets, useSecondTick } from "./PmMarkets";

const PLACES = Array.from({ length: HOME_MARKETS_WIDE }, (_, i) => i);

/**
 * Predictions on the first screen (ticket 123, mockup H1): the open markets closing soonest as the Predictions list's cards,
 * and "See all". Blocks hold the cards' places while the markets are read; with no open market, or none readable, the
 * section is not there. The window's width decides how many of the cards show (globals.css).
 */
export function HomeMarkets() {
  useSecondTick(true);
  const { feed, failed } = useMarkets();
  const now = Math.floor(Date.now() / 1000);
  const chosen = homeMarkets({ markets: feed?.markets, failed }, now);
  if (chosen === "none") return null;
  const loading = chosen === "loading";
  return (
    <section className="home-markets" aria-labelledby="home-markets-title" aria-busy={loading || undefined}>
      <div className="home-markets-head">
        <h2 className="home-markets-title" id="home-markets-title">
          Predictions
        </h2>
        <Button variant="quiet" size="text" href={PREDICTIONS}>
          See all <span aria-hidden="true">→</span>
        </Button>
      </div>
      {loading ? (
        <>
          <span className="visually-hidden" role="status">
            Loading markets
          </span>
          <div className="pb-list home-markets-list mk-skeleton" aria-hidden="true">
            {PLACES.map((place) => (
              <MarketCardSkeleton key={place} />
            ))}
          </div>
        </>
      ) : (
        <ul className="pb-list home-markets-list">
          {chosen.map((m) => (
            <MarketCard key={m.market} market={m} now={now} lead={false} />
          ))}
        </ul>
      )}
    </section>
  );
}
