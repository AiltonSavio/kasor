/** A market of an outside Venue, drawn with Kasor's own market components and marked by its source. */
export type SubjectKind = "nba" | "nfl" | "nhl" | "soccer" | "crypto" | "other";

export type OutsideMarket = {
  venue: "world";
  /** World gives Kasor no access yet: a bet on this market is play money and signs nothing. */
  simulated: true;
  kind: SubjectKind;
  /** The market's id at the source that prices it and decides its result (Jupiter, reading Polymarket). */
  marketId: string;
  /** What one Yes share and one No share cost, in micro-dollars. */
  yesUsd: number;
  noUsd: number;
};

export const WORLD_PREFIX = "world:";

export const isWorldAddress = (address: string): boolean => address.startsWith(WORLD_PREFIX);
export const worldAddress = (marketId: string): string => `${WORLD_PREFIX}${marketId}`;
export const worldMarketId = (address: string): string => address.slice(WORLD_PREFIX.length);

export const VENUE_CHIP = "World · Simulated";
/** The words a Player reads on a simulated bet: the one module that may say "Simulated" (ticket 171). */
/** What a placed play-money bet reports in place of a transaction signature. */
export const PLAY_SIGNATURE = "play-money";
export const SIMULATED_BET = "Simulated bet";
export const PLAY_MONEY_LABEL = "Play money";
export const SIMULATED_PLACED = "Simulated bet placed with play money.";
export const SIMULATED_SHORT = "short of play money";
export const SIMULATED_SENTENCE = "Simulated. Real World bets open when World gives Kasor access.";

const SUBJECT_ART: Record<SubjectKind, string> = {
  nba: "/markets/subject-basketball.webp",
  nfl: "/markets/subject-football.webp",
  nhl: "/markets/subject-hockey.webp",
  soccer: "/markets/subject-soccer.webp",
  crypto: "/markets/subject-crypto.webp",
  other: "/markets/subject-fallback.webp",
};

export const subjectArt = (kind: SubjectKind): string => SUBJECT_ART[kind];
