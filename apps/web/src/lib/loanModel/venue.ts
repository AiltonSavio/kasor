import type { Network } from "../config";
import type { LoanRef } from "../loanRef";
import type { OpenLoan } from "../loans";
import type { Position } from "../pm/position";
import type { PositionRead } from "../pm/positionRead";
import type { BetRead } from "../predict/betRead";
import type { StoredBet } from "../predict/store";
import type { Mark, SimulatedTrade } from "../trade";
import type { KeyValue, VenueReads } from "./ports";

export type VenueKey = "pm" | "phoenix" | "practice" | "predict" | "none";

export type ExitKind =
  | "repay"
  | "repay-with-winnings"
  | "giveup"
  | "collect"
  | "claim-winnings"
  | "close-trade";

/** One Exit the screen lists: open, or closed and why. `amount` is what the button names. */
export type Offer = { exit: ExitKind; open: boolean; why?: "not-player" | "no-wallet"; amount: bigint };

export type ChartPoint = { time: number; price: bigint };
export type TradeShown = { trade: SimulatedTrade; price?: bigint; mark?: Mark; points: ChartPoint[] };

/** What each Venue shows of its Position: plain data, drawn by that Venue's panel. */
export type VenueShows = {
  pm: { position: Position; ref: LoanRef; checking: boolean; read?: PositionRead };
  phoenix: TradeShown & { balance?: bigint; owns: boolean };
  practice: TradeShown;
  /** `read` is undefined until the bet is first read. */
  predict: { bet: StoredBet; read?: BetRead };
  none: { walletPositionsOf?: string };
};

export type VenueView = { [K in VenueKey]: { key: K } & VenueShows[K] }[VenueKey];

/** The Loan as a Venue sees it. */
export type VenueCtx = {
  now: number;
  ref?: LoanRef;
  /** The Loan the screen shows: drawn, or null once it closed. */
  loan: OpenLoan | null;
  closedAt?: number;
  viewer?: string;
  isPlayer: boolean;
};

/** For each look: when the last one that answered was asked, when its answer came, and whether it failed. */
export type Looked = Partial<Record<string, { at: number; heard: number; failed: boolean }>>;

export type LookEnv = { reads: VenueReads; store: KeyValue; network: Network };

export type Absorbed<S, F> = {
  stored: S;
  facts: F;
  /** The stored Position changed: write it back. */
  save?: boolean;
  /** The look wrote storage itself: recall the Position. */
  recall?: boolean;
};

/**
 * One Venue: recall its Position from storage, look outside (the only part that does), and pure
 * parts that fold a look in, say when the next look is due, and show the Position.
 */
export type Venue<K extends VenueKey, S, F> = {
  key: K;
  recall(ref: LoanRef, store: Pick<Storage, "getItem">, network: Network): S | undefined;
  start(stored: S): F;
  looks: Record<string, (stored: S, facts: F, env: LookEnv, ctx: VenueCtx) => Promise<unknown>>;
  absorb(stored: S, facts: F, look: string, value: unknown, at: number, ctx: VenueCtx): Absorbed<S, F>;
  /** An Exit on this screen ended the Loan. */
  ended?(stored: S, facts: F, at: number): Absorbed<S, F>;
  due(stored: S, facts: F, looked: Looked, ctx: VenueCtx): Partial<Record<string, number>>;
  show(stored: S, facts: F, ctx: VenueCtx): VenueShows[K];
  /** The Position's own moves, and winnings a Repay can take. */
  offers(stored: S, facts: F, ctx: VenueCtx): Offer[];
  save?(stored: S, store: Pick<Storage, "setItem">, network: Network): void;
};

// biome-ignore lint/suspicious/noExplicitAny: the registry holds adapters of every stored and facts type
export type AnyVenue = Venue<VenueKey, any, any>;

/** An Exit only the Player may take: open for them, closed (and why) for anyone else. */
export const playerOffer = (
  exit: ExitKind,
  amount: bigint,
  ctx: Pick<VenueCtx, "isPlayer" | "viewer">,
): Offer =>
  ctx.isPlayer
    ? { exit, open: true, amount }
    : { exit, open: false, why: ctx.viewer ? "not-player" : "no-wallet", amount };

/** Due at once. */
export const AT_ONCE = 0;

/**
 * A look repeated every `ms` from when the last was asked (an interval); at once when never asked,
 * or when the last look answered and its answer changed the Position (the screen looks again after
 * every change, once).
 */
export function every(
  ms: number,
  last: { at: number; failed: boolean } | undefined,
  changed?: boolean,
): number {
  if (!last || (changed && !last.failed)) return AT_ONCE;
  return last.at + ms;
}

/** A look asked again `ms` after the last answer came back; at once when never asked. */
export const afterAnswer = (ms: number, last: { heard: number } | undefined): number =>
  last ? last.heard + ms : AT_ONCE;
