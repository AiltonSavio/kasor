import type { Market } from "@/lib/pm/market";
import { selectWorld } from "@/lib/pm/worldSelect";
import { getMarket } from "@/lib/predict/api";
import { PREDICTION_API } from "@/lib/predict/order";

/**
 * Where the World preview's markets, prices and results come from: Jupiter's keyless prediction API, which reads
 * Polymarket. This is the one place to replace with World's own API once World gives Kasor a key.
 */

/** Keyless requests are limited to one every two seconds; every read of this module is spaced beyond that. */
const GAP_MS = 2_500;
const LIST_TTL_SECONDS = 60;
const RESULT_TTL_SECONDS = 30;
const READS = [
  "category=sports&subcategory=nba&filter=upcoming&start=0&end=12",
  "category=sports&subcategory=nfl&filter=upcoming&start=0&end=12",
  "category=crypto&filter=live&start=0&end=40",
];

export type WorldDeps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** The clock the requests are spaced by, in milliseconds. */
  nowMs?: () => number;
};

const nowSeconds = () => Math.floor(Date.now() / 1000);
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let cached: { at: number; markets: Market[] } | undefined;
let refreshing: Promise<Market[]> | undefined;
const results = new Map<string, { at: number; result: "yes" | "no" | null }>();
let lastCall = 0;
let queue: Promise<unknown> = Promise.resolve();

export function resetWorldSource() {
  cached = undefined;
  refreshing = undefined;
  results.clear();
  lastCall = 0;
  queue = Promise.resolve();
}

/** Runs one request at a time, at least GAP_MS after the previous one. */
function spaced<T>(deps: WorldDeps, run: () => Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    const clock = deps.nowMs ?? Date.now;
    const gap = lastCall + GAP_MS - clock();
    if (lastCall > 0 && gap > 0) await (deps.sleep ?? wait)(gap);
    lastCall = clock();
    return run();
  });
  queue = next.catch(() => undefined);
  return next;
}

async function read(deps: WorldDeps): Promise<Market[]> {
  const fetchFn = deps.fetch ?? fetch;
  const now = (deps.now ?? nowSeconds)();
  const events = new Map<unknown, unknown>();
  let succeeded = 0;
  for (const query of READS) {
    try {
      const res = await spaced(deps, () => fetchFn(`${PREDICTION_API}/events?includeMarkets=true&${query}`));
      if (!res.ok) continue;
      const data = ((await res.json()) as { data?: unknown }).data;
      succeeded++;
      for (const event of Array.isArray(data) ? data : []) {
        const id = (event as { eventId?: unknown } | null)?.eventId;
        if (id !== undefined && !events.has(id)) events.set(id, event);
      }
    } catch {}
  }
  if (succeeded === 0) throw new Error("The World preview's markets could not be read");
  return selectWorld([...events.values()], now);
}

function refresh(deps: WorldDeps): Promise<Market[]> {
  refreshing ??= read(deps)
    .then((markets) => {
      cached = { at: (deps.now ?? nowSeconds)(), markets };
      return markets;
    })
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

/** The World preview's open markets: the last list while it is fresh, and while a newer one is being read. */
export async function loadWorldMarkets(deps: WorldDeps = {}): Promise<Market[]> {
  const now = (deps.now ?? nowSeconds)();
  const open = (markets: Market[]) => markets.filter((m) => m.end > now);
  if (cached && now - cached.at < LIST_TTL_SECONDS) return open(cached.markets);
  if (cached) {
    refresh(deps).catch(() => undefined);
    return open(cached.markets);
  }
  return open(await refresh(deps));
}

/** A market's result at the source: Yes or No once decided, null while it is not, undefined when it cannot be read. */
export async function readWorldResult(
  marketId: string,
  deps: WorldDeps = {},
): Promise<"yes" | "no" | null | undefined> {
  const now = (deps.now ?? nowSeconds)();
  const known = results.get(marketId);
  if (known && (known.result !== null || now - known.at < RESULT_TTL_SECONDS)) return known.result;
  try {
    const live = await spaced(deps, () => getMarket(marketId, deps.fetch));
    results.set(marketId, { at: now, result: live.result });
    return live.result;
  } catch {
    return known?.result;
  }
}
