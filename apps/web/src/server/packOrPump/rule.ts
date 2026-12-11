// Pack or Pump's rule, in one place: which new Solana coins count, when $25 goes in and comes out, what counts as gone,
// and the four bands.

/** A coin counts if at least this much traded in its launch hour. Fixed at entry, so a coin that later died stays in. */
export const FLOOR_USD = 10_000;
/** Bought at the close of the launch hour, sold at the close of the hour 72 hours later. */
export const HOLD_HOURS = 72;
/** A token with less than this left across all its pools is gone: a total loss, whatever its last price says. */
export const VANISHED_BELOW_USD = 1_000;
/** The board reads the coins launched in the week before the newest one it could have measured. */
export const WINDOW_DAYS = 7;
/** A price past this many times the entry is a rugged pool's broken price: such a coin is never an example. */
const EXAMPLE_RATIO_MAX = 1_000;
/** A coin whose last trade was this long before the exit had stopped trading. */
export const STOPPED_HOURS = 24;
export const EXAMPLES_PER_BAND = 3;
/** One coin against a pack: the hours of its prices read, 30 days in one request. */
export const RANGE_HOURS = 720;
/** A coin needs three days and a few hours of prices: fewer three-day holds than this is not a range. */
export const MIN_HOLDS = 6;

export const HOUR = 3600;

export type Candle = { at: number; close: number; volume: number };

export type Origin = "launchpad" | "dex";

/** A new coin as its launch pool showed it. */
export type Launch = {
  pool: string;
  token: string;
  dex: string;
  origin: Origin;
  symbol: string;
  name: string;
  image?: string;
  launchSec: number;
};

export type Measured = Launch & {
  kind: "measured";
  /** What $1 at entry was worth at the exit. */
  ratio: number;
  vanished: boolean;
  /** Hours between the exit and the last trade at or before it. */
  staleHours: number;
  launchVolumeUsd: number;
  /** The hold hour by hour, from entry to exit, as a share of the entry. */
  path: number[];
};
export type LeftOut = Launch & { kind: "left out"; reason: LeftOutReason };
export type LeftOutReason = "no trade in its launch hour" | "under the floor" | "an older coin";

export const BANDS = ["lostOverHalf", "lostSome", "aboutEven", "doubled"] as const;
export type Band = (typeof BANDS)[number];

/**
 * "About even" also holds a gain under 2x, so four bands hold every outcome; a coin up 10% to 2x after 72 hours is
 * rare (under 1% of measured launches).
 */
export function bandOf(ratio: number): Band {
  if (ratio < 0.5) return "lostOverHalf";
  if (ratio < 0.9) return "lostSome";
  if (ratio < 2) return "aboutEven";
  return "doubled";
}

export const launchHourOf = (launchSec: number) => Math.floor(launchSec / HOUR) * HOUR;
/** The hour the exit candle opens: its close is 72 hours after the entry's close. */
export const exitHourOf = (launchSec: number) => launchHourOf(launchSec) + HOLD_HOURS * HOUR;
/** The first moment a coin can be measured: its exit candle has closed. */
export const measurableAt = (launchSec: number) => exitHourOf(launchSec) + HOUR;

export const fourFigures = (n: number) => Number(n.toPrecision(4));

/**
 * One coin, from its launch pool's hourly candles, the candles of the pool it trades in now when that is another one
 * (a launchpad coin moves to a DEX when it graduates), and its token's liquidity now.
 */
export function measureCoin(
  launch: Launch,
  launchPool: Candle[],
  topPool: Candle[] | undefined,
  token: { reserveUsd: number },
): Measured | LeftOut {
  const launchHour = launchHourOf(launch.launchSec);
  const exitHour = exitHourOf(launch.launchSec);
  const first = launchPool.find((c) => c.at === launchHour);
  if (!first) return { ...launch, kind: "left out", reason: "no trade in its launch hour" };
  if (first.volume < FLOOR_USD) return { ...launch, kind: "left out", reason: "under the floor" };
  if (topPool?.some((c) => c.at < launchHour))
    return { ...launch, kind: "left out", reason: "an older coin" };

  // Each hour's price from whichever pool traded more in it.
  const byHour = new Map<number, Candle>();
  for (const c of [...launchPool, ...(topPool ?? [])]) {
    if (c.at < launchHour || c.at > exitHour) continue;
    const had = byHour.get(c.at);
    if (!had || c.volume > had.volume) byHour.set(c.at, c);
  }
  const entry = first.close;
  const path: number[] = [];
  let last = first;
  for (let at = launchHour; at <= exitHour; at += HOUR) {
    last = byHour.get(at) ?? last;
    path.push(fourFigures(last.close / entry));
  }
  const vanished = token.reserveUsd < VANISHED_BELOW_USD;
  if (vanished) path[path.length - 1] = 0;
  return {
    ...launch,
    kind: "measured",
    ratio: vanished ? 0 : last.close / entry,
    vanished,
    staleHours: (exitHour - last.at) / HOUR,
    launchVolumeUsd: first.volume,
    path,
  };
}

export type Example = Pick<Measured, "symbol" | "name" | "image" | "pool" | "ratio" | "vanished" | "path">;

export type CoinBoard = {
  coins: number;
  /** The first and last launch counted. */
  fromSec: number;
  toSec: number;
  bands: Record<Band, number>;
  /** The middle coin's ratio: half did better, half worse. */
  typical: number;
  worst: number;
  vanished: number;
  /** Coins about even only because nobody traded them in the day before the exit. */
  stopped: number;
  origins: Record<Origin, { coins: number; typical: number }>;
  examples: Record<Band, Example[]>;
};

/** An example coin shows a real move: no broken price on the way, and a coin that was gone or still trading. */
const showable = (c: Measured) =>
  Math.max(c.ratio, ...c.path) <= EXAMPLE_RATIO_MAX && (c.vanished || c.staleHours < STOPPED_HOURS);

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return 0;
  const mid = s.length >> 1;
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

/** The board: every coin measured whose launch falls in the week before the newest launch measurable at `nowSec`. */
export function coinBoard(measured: Measured[], nowSec: number): CoinBoard {
  const since = nowSec - measurableAt(0) - WINDOW_DAYS * 24 * HOUR;
  const coins = measured.filter((c) => c.launchSec > since);
  const n = coins.length;
  const share = (k: number) => (n === 0 ? 0 : Number((k / n).toFixed(4)));
  const inBand = (band: Band) => coins.filter((c) => bandOf(c.ratio) === band);
  const origin = (o: Origin) => {
    const of = coins.filter((c) => c.origin === o);
    return { coins: of.length, typical: fourFigures(median(of.map((c) => c.ratio))) };
  };
  const example = (c: Measured): Example => ({
    symbol: c.symbol,
    name: c.name,
    ...(c.image ? { image: c.image } : {}),
    pool: c.pool,
    ratio: c.ratio,
    vanished: c.vanished,
    path: c.path,
  });
  const launches = coins.map((c) => c.launchSec);
  return {
    coins: n,
    fromSec: n ? Math.min(...launches) : 0,
    toSec: n ? Math.max(...launches) : 0,
    bands: Object.fromEntries(BANDS.map((b) => [b, share(inBand(b).length)])) as Record<Band, number>,
    typical: fourFigures(median(coins.map((c) => c.ratio))),
    worst: n ? Math.min(...coins.map((c) => c.ratio)) : 0,
    vanished: share(coins.filter((c) => c.vanished).length),
    stopped: share(
      coins.filter((c) => bandOf(c.ratio) === "aboutEven" && c.staleHours >= STOPPED_HOURS).length,
    ),
    origins: { launchpad: origin("launchpad"), dex: origin("dex") },
    examples: Object.fromEntries(
      BANDS.map((b) => [
        b,
        inBand(b)
          .filter((c) => showable(c))
          .sort((a, b2) => b2.launchVolumeUsd - a.launchVolumeUsd)
          .filter((c, i, list) => list.findIndex((o) => o.symbol === c.symbol) === i)
          .slice(0, EXAMPLES_PER_BAND)
          .map(example),
      ]),
    ) as Record<Band, Example[]>,
  };
}
