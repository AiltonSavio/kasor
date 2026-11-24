import { PREDICTION_API } from "@/lib/predict/order";

/** What the list needs of one event: the title and close, and its winner markets or open price markets with their prices. */
export type FeedEvent = {
  eventId: string;
  category: string;
  tags: string[];
  metadata: { title: string; closeTime?: string; slug?: string };
  markets: {
    provider: string;
    marketId: string;
    status: string;
    title: string;
    openTime: number;
    closeTime: number;
    sportsMarketType: string | null;
    pricing: { buyYesPriceUsd?: number; buyNoPriceUsd?: number };
  }[];
};
export type Feed = { fetchedAt: number; events: FeedEvent[] };

/** Keyless requests are limited to one every two seconds; each set of reads is spaced beyond that. */
const GAP_MS = 2_500;
const TTL_SECONDS = 60;
const MAX_MARKETS = 16;
/** Sports events soonest to start first, then the crypto lists. */
const READS = [
  "category=sports&filter=upcoming&start=0&end=40",
  "category=sports&filter=upcoming&start=40&end=80",
  "category=crypto&filter=trending&start=0&end=40",
  "category=crypto&filter=new&start=0&end=40",
];

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);

function slim(raw: unknown): FeedEvent | undefined {
  const e = obj(raw);
  const eventId = e?.eventId;
  const category = e?.category;
  if (typeof eventId !== "string" || (category !== "sports" && category !== "crypto")) return undefined;
  const meta = obj(e?.metadata);
  const markets = (Array.isArray(e?.markets) ? e.markets : []).flatMap((m) => {
    const x = obj(m);
    if (!x || x.status !== "open" || typeof x.marketId !== "string" || typeof x.closeTime !== "number")
      return [];
    const type = typeof x.sportsMarketType === "string" ? x.sportsMarketType : null;
    if (category === "sports" ? type !== "moneyline" : type !== null) return [];
    const pricing = obj(x.pricing);
    return [
      {
        provider: String(x.provider ?? ""),
        marketId: x.marketId,
        status: "open",
        title: String(x.title ?? x.marketId),
        openTime: typeof x.openTime === "number" ? x.openTime : 0,
        closeTime: x.closeTime,
        sportsMarketType: type,
        pricing: {
          ...(typeof pricing?.buyYesPriceUsd === "number" ? { buyYesPriceUsd: pricing.buyYesPriceUsd } : {}),
          ...(typeof pricing?.buyNoPriceUsd === "number" ? { buyNoPriceUsd: pricing.buyNoPriceUsd } : {}),
        },
      },
    ];
  });
  if (markets.length === 0) return undefined;
  return {
    eventId,
    category,
    tags: Array.isArray(e?.tags) ? e.tags.filter((t): t is string => typeof t === "string") : [],
    metadata: {
      title: String(meta?.title ?? eventId),
      closeTime: typeof meta?.closeTime === "string" ? meta.closeTime : undefined,
      slug: typeof meta?.slug === "string" ? meta.slug : undefined,
    },
    markets: markets.slice(0, MAX_MARKETS),
  };
}

export type FeedDeps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Unix seconds. */
  now?: () => number;
};

let cached: Feed | undefined;
let inFlight: Promise<Feed> | undefined;
export function resetFeedCache() {
  cached = undefined;
  inFlight = undefined;
}

async function read(deps: FeedDeps): Promise<Feed> {
  const fetchFn = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const events = new Map<string, FeedEvent>();
  let succeeded = 0;
  for (const [i, query] of READS.entries()) {
    if (i > 0) await sleep(GAP_MS);
    try {
      const res = await fetchFn(`${PREDICTION_API}/events?includeMarkets=true&${query}`);
      if (!res.ok) continue;
      const data = obj(await res.json())?.data;
      succeeded++;
      for (const raw of Array.isArray(data) ? data : []) {
        const e = slim(raw);
        if (e && !events.has(e.eventId)) events.set(e.eventId, e);
      }
    } catch {
      // a list that cannot be read is left out
    }
  }
  if (succeeded === 0) throw new Error("The market lists could not be read");
  return { fetchedAt: (deps.now ?? (() => Math.floor(Date.now() / 1000)))(), events: [...events.values()] };
}

/** The events the Predictions tab chooses from, read at most once a minute however many Players ask. */
export async function loadFeed(deps: FeedDeps = {}): Promise<Feed> {
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (cached && now - cached.fetchedAt < TTL_SECONDS) return cached;
  inFlight ??= read(deps)
    .then((feed) => {
      cached = feed;
      return feed;
    })
    .finally(() => {
      inFlight = undefined;
    });
  return inFlight;
}
