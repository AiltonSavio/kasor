import eventsJson from "../fixtures/predict-events.json";
import roundsJson from "../fixtures/predict-rounds.json";

export type FixtureMarket = {
  provider: string;
  marketId: string;
  status: string;
  tradable?: boolean;
  title: string;
  openTime: number;
  closeTime: number;
  sportsMarketType?: string | null;
  pricing?: { buyYesPriceUsd?: number; buyNoPriceUsd?: number };
};
export type FixtureEvent = {
  eventId: string;
  category: string;
  metadata: { title: string };
  markets: FixtureMarket[];
};

/** Real listings read on 2026-11-24, trimmed; `now` is the moment they were read. */
export const real = eventsJson as unknown as { now: number; events: FixtureEvent[] };
export const rounds = roundsJson as unknown as { events: FixtureEvent[] };
