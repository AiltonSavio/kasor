import { isAddress } from "@solana/kit";
import { COIN_WORDS } from "@/lib/coinRange";
import { type CoinGecko, CoinGeckoUnavailable } from "./coingecko";
import { parseCandles } from "./coins/coingeckoReads";
import {
  type ChipCoin,
  type CoinRange,
  holdRange,
  MEASURABLE_AFTER_SEC,
  parseTokenPools,
  parseTrending,
  rangePaths,
  TRENDING_CHIPS,
} from "./coins/coinRange";
import { definiteCache } from "./definiteCache";
import { createLimiter, limitMessage } from "./limiter";
import { publicPolicy, REFRESH_AT_HEADER } from "./publicCache";
import { visitorAddress } from "./visitor";

/** A coin's range moves by the hour. */
export const RANGE_KEPT_MS = 3_600_000;
/** An address CoinGecko holds no coin or pool for may be indexed minutes later. */
export const MISS_KEPT_MS = 600_000;
export const TRENDING_KEPT_MS = 600_000;
/** How long the edge may share an answer: the server keeps its own copy longer. */
const EDGE_SECONDS = { range: 600, miss: 60, trending: 300 };
/** Trending coins old enough to measure that are read, at most: each costs two CoinGecko reads an hour. */
const MEASURED_AT_MOST = 10;
const missed = (range: CoinRange) => range.state === "unknown" || range.state === "no-pool";

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

/** One coin's range from CoinGecko: its token and deepest pool, then that pool's hours. */
async function readRange(coingecko: CoinGecko, mint: string, nowSec: number): Promise<CoinRange> {
  const token = await coingecko.read(rangePaths.token(mint));
  if (!token.found) return { state: "unknown" };
  const { coin, pool } = parseTokenPools(mint, token.body);
  if (!pool) return { state: "no-pool", coin };
  const hours = await coingecko.read(rangePaths.hours(pool.address, mint));
  const candles = hours.found ? parseCandles(hours.body) : [];
  if (candles.length === 0) return { state: "no-pool", coin };
  const range = holdRange(candles, nowSec);
  if (range.kind === "too-new") return { state: "too-new", coin, pool, hours: range.hours };
  const { kind: _, ...holds } = range;
  return { state: "measured", coin, pool, ...holds };
}

async function fromCoinGecko(
  read: () => Promise<{ body: unknown; seconds: number }>,
  now: () => number,
): Promise<Response> {
  try {
    const { body, seconds } = await read();
    return reply(200, body, {
      "cache-control": publicPolicy(seconds),
      ...(seconds >= 1 ? { [REFRESH_AT_HEADER]: String(now() + Math.floor(seconds * 500)) } : {}),
    });
  } catch (e) {
    if (e instanceof CoinGeckoUnavailable) return reply(503, { error: COIN_WORDS.unavailable });
    throw e;
  }
}

/**
 * The coins trending on Solana (kept ten minutes, one CoinGecko read for every visitor) and
 * one coin's range (kept an hour), each visitor's range reads limited like the token verdicts.
 */
export function createCoinRoutes(deps: {
  coingecko: () => CoinGecko;
  now?: () => number;
  perMinute?: number;
}) {
  const now = deps.now ?? Date.now;
  const limiter = createLimiter({ windowMs: 60_000, max: deps.perMinute ?? 10, now });
  const ranges = definiteCache<CoinRange>((r) => (missed(r) ? MISS_KEPT_MS : RANGE_KEPT_MS), now);
  const trending = definiteCache<ChipCoin[]>(TRENDING_KEPT_MS, now);
  let coingecko: CoinGecko | undefined;
  const client = () => {
    coingecko ??= deps.coingecko();
    return coingecko;
  };

  const rangeOf = (mint: string) =>
    ranges.get(mint, () => readRange(client(), mint, Math.floor(now() / 1000)));

  /** The trending coins old enough to measure, measured (each kept like any range), the first six that are. */
  async function chips(): Promise<ChipCoin[]> {
    const nowSec = Math.floor(now() / 1000);
    const candidates = parseTrending((await client().read(rangePaths.trending)).body)
      .filter((c) => c.openedSec > 0 && nowSec - c.openedSec >= MEASURABLE_AFTER_SEC)
      .slice(0, MEASURED_AT_MOST);
    const read = await Promise.allSettled(candidates.map((c) => rangeOf(c.coin.mint)));
    if (read.length > 0 && read.every((r) => r.status === "rejected")) throw read[0].reason;
    const out: ChipCoin[] = [];
    read.forEach((r, i) => {
      const candidate = candidates[i];
      if (candidate && r.status === "fulfilled" && r.value.state === "measured")
        out.push({
          ...candidate.coin,
          range: r.value,
          ...(candidate.change24h === undefined ? {} : { change24h: candidate.change24h }),
        });
    });
    return out.slice(0, TRENDING_CHIPS);
  }

  return {
    trending: (_request: Request) =>
      fromCoinGecko(
        async () => ({
          body: { coins: await trending.get("solana", chips) },
          seconds: EDGE_SECONDS.trending,
        }),
        now,
      ),
    range: async (request: Request, mint: string) => {
      if (!isAddress(mint)) return reply(400, { error: COIN_WORDS.notAddress });
      const hit = limiter.hit(visitorAddress(request));
      if (!hit.ok)
        return reply(
          429,
          { error: limitMessage(hit.retryAfterSecs) },
          { "retry-after": String(hit.retryAfterSecs) },
        );
      return fromCoinGecko(async () => {
        const range = await rangeOf(mint);
        return { body: range, seconds: missed(range) ? EDGE_SECONDS.miss : EDGE_SECONDS.range };
      }, now);
    },
  };
}
