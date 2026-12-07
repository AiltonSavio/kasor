"use client";

import { NETWORK } from "@/lib/config";
import { useMarkets } from "@/lib/data/markets";
import { HOME_MARKETS_WIDE, homeMarkets } from "@/lib/pm/homeMarkets";
import { PREDICTIONS } from "@/lib/routes";
import { Button } from "./Button";
import { JupiterMarkets } from "./JupiterMarkets";
import { MarketCard } from "./MarketCard";
import { MarketCardSkeleton } from "./MarketListSkeleton";
import { NoMarkets } from "./NoMarkets";
import { useHidden } from "./useHidden";
import { useSecondTick } from "./useSecondTick";

const PLACES = Array.from({ length: HOME_MARKETS_WIDE }, (_, i) => i);

export function HomeMarkets() {
  const hidden = useHidden();
  if (hidden.includes("predictions")) return null;
  if (NETWORK === "mainnet")
    return (
      <section className="home-markets" aria-labelledby="home-markets-title">
        <HomeMarketsHead />
        <JupiterMarkets layout="home" />
      </section>
    );
  return <DevnetHomeMarkets />;
}

function HomeMarketsHead() {
  return (
    <div className="home-markets-head">
      <h2 className="home-markets-title" id="home-markets-title">
        Predictions
      </h2>
      <Button variant="quiet" size="text" href={PREDICTIONS}>
        See all <span aria-hidden="true">→</span>
      </Button>
    </div>
  );
}

function DevnetHomeMarkets() {
  useSecondTick(true);
  const { feed, failed } = useMarkets();
  const now = Math.floor(Date.now() / 1000);
  const chosen = homeMarkets({ markets: feed?.markets, failed }, now);
  if (chosen === "none" && failed && !feed) return null;
  const loading = chosen === "loading";
  return (
    <section className="home-markets" aria-labelledby="home-markets-title" aria-busy={loading || undefined}>
      <HomeMarketsHead />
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
      ) : chosen === "none" ? (
        <NoMarkets />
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
