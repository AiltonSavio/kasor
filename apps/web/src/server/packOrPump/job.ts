// The Pack or Pump job: one round an hour keeps a recording of new Solana coins and measures each by the rule once its
// 72 hours are up, so the screen never waits on CoinGecko. Two ways in, one recording:
// - every plan: the newest pools (`new_pools`), the Demo plan's only window, polled every few hours; a pool is kept if
//   at least the floor traded in its first six hours, read once its launch hour is over, and measured exactly later.
// - the Analyst plan (until 2026-12-31): each hour of launches 73 to 168 hours old from the megafilter, an even sample
//   across the day, measured at once.

import {
  MULTI_MAX,
  NEW_POOL_PAGES,
  parseCandles,
  parseLaunches,
  parseSixHourVolumes,
  parseTokensNow,
  paths,
  type TokenNow,
} from "./coingeckoReads";
import {
  type CoinBoard,
  coinBoard,
  exitHourOf,
  FLOOR_USD,
  type Launch,
  type LeftOut,
  type Measured,
  measurableAt,
  measureCoin,
  WINDOW_DAYS,
} from "./rule";

export type Plan = "pro" | "demo";
export type CgAnswer = { status: number; body: unknown };
/** One GET of a CoinGecko path, sent with the key of `plan`. A request that never got an answer is status 0. */
export type CgAsk = (path: string) => Promise<CgAnswer>;
export type CoinGeckoLine = { ask: CgAsk; plan: Plan };

export type Coin = {
  launch: Launch;
  source: "poll" | "sample";
  /** seen: kept until its launch hour is over; candidate: to be measured once its 72 hours are up; done: has a result. */
  step: "seen" | "candidate" | "done";
  result?: Measured | LeftOut;
};

/** Everything the job keeps between rounds: one coin per token, at its first pool. */
export type Recording = {
  version: 1;
  coins: { [token: string]: Coin };
  /** The clock hours (hour number since 1970) whose launches the megafilter was sampled for. */
  sampledHours: number[];
  lastPollSec?: number;
};

export type StoredBoard = {
  computedAtSec: number;
  /** analyst: the megafilter's sample fed this round; demo: only the recorder's own polls of new pools. */
  plan: "analyst" | "demo";
  coin: CoinBoard;
  sources: { poll: number; sample: number };
};

const HOUR = 3600;
/** How often the newest pools are read: the Demo plan's 10,000 credits a month allow about six polls a day. */
export const POLL_EVERY_SEC: Record<Plan, number> = { pro: HOUR, demo: 4 * HOUR };
/** A round started by a timer may run a few minutes early. */
const POLL_SLACK_SEC = 300;
/** The megafilter drops pools older than seven days (ticket 176). */
const SAMPLE_AGES = { from: 73, to: 168 };
const SAMPLE_PAGES = 4;
/** A first round fills the week in about eight rounds, each well inside its hour. */
const SAMPLE_HOURS_PER_ROUND = 12;
/** Coins measured at once: the client paces every request under the plan's limit. */
const MEASURING_AT_ONCE = 4;
/** The Demo plan's budget for measuring in one round. */
const MEASURE_MAX: Record<Plan, number> = { pro: 2_500, demo: 40 };

export const emptyRecord = (): Recording => ({ version: 1, coins: {}, sampledHours: [] });

function keep(record: Recording, launch: Launch, source: Coin["source"]) {
  const had = record.coins[launch.token];
  if (had && (had.step === "done" || had.launch.launchSec <= launch.launchSec)) return;
  record.coins[launch.token] = { launch, source, step: source === "sample" ? "candidate" : "seen" };
}

async function poll(cg: CoinGeckoLine, record: Recording, nowSec: number) {
  if (
    record.lastPollSec !== undefined &&
    nowSec - record.lastPollSec < POLL_EVERY_SEC[cg.plan] - POLL_SLACK_SEC
  )
    return;
  for (let page = 1; page <= NEW_POOL_PAGES; page++) {
    const answer = await cg.ask(paths.newPools(page));
    if (answer.status !== 200) break;
    if (page === 1) record.lastPollSec = nowSec;
    const launches = parseLaunches(answer.body);
    for (const launch of launches) keep(record, launch, "poll");
    if (launches.length < 20) break;
  }
}

/** Samples hours of launches from the megafilter; false when the key is refused it (the Analyst access has ended). */
async function sample(cg: CoinGeckoLine, record: Recording, nowSec: number): Promise<boolean> {
  if (cg.plan !== "pro") return false;
  const hourNow = Math.floor(nowSec / HOUR);
  let read = 0;
  for (let age = SAMPLE_AGES.from; age < SAMPLE_AGES.to && read < SAMPLE_HOURS_PER_ROUND; age++) {
    const hour = hourNow - age;
    if (record.sampledHours.includes(hour)) continue;
    read++;
    let complete = true;
    for (let page = 1; page <= SAMPLE_PAGES; page++) {
      const answer = await cg.ask(paths.launchHour(age, page));
      if (answer.status === 401 || answer.status === 403) return false;
      if (answer.status !== 200) {
        complete = false;
        break;
      }
      const launches = parseLaunches(answer.body);
      for (const launch of launches) keep(record, launch, "sample");
      if (launches.length < 20) break;
    }
    if (complete) record.sampledHours.push(hour);
  }
  record.sampledHours = record.sampledHours.filter((h) => h > hourNow - SAMPLE_AGES.to - 24);
  return true;
}

/** A polled coin is kept once its launch hour is over if at least the floor traded in its first six hours. */
async function sift(cg: CoinGeckoLine, record: Recording, nowSec: number) {
  const due = Object.values(record.coins).filter(
    (c) => c.step === "seen" && nowSec >= Math.floor(c.launch.launchSec / HOUR) * HOUR + HOUR,
  );
  for (let i = 0; i < due.length; i += MULTI_MAX) {
    const batch = due.slice(i, i + MULTI_MAX);
    const answer = await cg.ask(paths.pools(batch.map((c) => c.launch.pool)));
    if (answer.status !== 200) return;
    const volumes = parseSixHourVolumes(answer.body);
    for (const coin of batch) {
      const volume = volumes.get(coin.launch.pool);
      // Six hours on, the volume no longer covers the launch hour: the exact check at the exit decides.
      const covers = nowSec - Math.floor(coin.launch.launchSec / HOUR) * HOUR <= 6 * HOUR;
      if (covers && volume !== undefined && volume < FLOOR_USD) {
        coin.step = "done";
        coin.result = { ...coin.launch, kind: "left out", reason: "under the floor" };
      } else coin.step = "candidate";
    }
  }
}

async function candlesOf(cg: CoinGeckoLine, pool: string, launch: Launch) {
  const answer = await cg.ask(paths.poolHours(pool, launch.token, exitHourOf(launch.launchSec) + HOUR));
  return answer.status === 200 ? parseCandles(answer.body) : undefined;
}

async function measure(cg: CoinGeckoLine, record: Recording, nowSec: number) {
  const due = Object.values(record.coins)
    .filter((c) => c.step === "candidate" && nowSec >= measurableAt(c.launch.launchSec))
    .slice(0, MEASURE_MAX[cg.plan]);
  for (let i = 0; i < due.length; i += MULTI_MAX) {
    const batch = due.slice(i, i + MULTI_MAX);
    const answer = await cg.ask(paths.tokens(batch.map((c) => c.launch.token)));
    if (answer.status !== 200) return;
    const tokens = parseTokensNow(answer.body);
    const queue = [...batch];
    const worker = async () => {
      for (let coin = queue.shift(); coin; coin = queue.shift()) {
        // CoinGecko lists no token that has no pool left: it is gone.
        const now: TokenNow = tokens.get(coin.launch.token) ?? { reserveUsd: 0 };
        const launchPool = await candlesOf(cg, coin.launch.pool, coin.launch);
        if (!launchPool) continue;
        let topPool: Awaited<ReturnType<typeof candlesOf>>;
        if (now.topPool && now.topPool !== coin.launch.pool) {
          topPool = await candlesOf(cg, now.topPool, coin.launch);
          if (!topPool) continue;
        }
        coin.result = measureCoin(coin.launch, launchPool, topPool, now);
        coin.step = "done";
      }
    };
    await Promise.all(Array.from({ length: MEASURING_AT_ONCE }, worker));
  }
}

/** One round: read what is due, measure what is ready, forget what the board no longer reads, and compute the board. */
export async function runRound(input: {
  cg: CoinGeckoLine;
  nowSec: number;
  record: Recording;
}): Promise<{ record: Recording; board: StoredBoard }> {
  const { cg, nowSec } = input;
  const record: Recording = structuredClone(input.record);
  await poll(cg, record, nowSec);
  const sampled = await sample(cg, record, nowSec);
  await sift(cg, record, nowSec);
  await measure(cg, record, nowSec);

  const forgetBefore = nowSec - measurableAt(0) - (WINDOW_DAYS + 1) * 24 * HOUR;
  for (const [token, coin] of Object.entries(record.coins))
    if (coin.launch.launchSec < forgetBefore) delete record.coins[token];

  const measured = Object.values(record.coins).flatMap((c) =>
    c.result?.kind === "measured" ? [{ ...c.result, source: c.source }] : [],
  );
  const coin = coinBoard(measured, nowSec);
  const counted = measured.filter((m) => m.launchSec >= coin.fromSec);
  return {
    record,
    board: {
      computedAtSec: nowSec,
      plan: sampled ? "analyst" : "demo",
      coin,
      sources: {
        poll: counted.filter((m) => m.source === "poll").length,
        sample: counted.filter((m) => m.source === "sample").length,
      },
    },
  };
}
