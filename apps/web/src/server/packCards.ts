// What a pack holds and what it paid out lately, from Collector Crypt's own keyless endpoints: `getNfts` (the cards a
// machine holds, highest insured value first) and `getAllWinners` (its pulls, newest first). Both answer with
// text/plain, so the body is parsed by hand. Every page is cached for five minutes per machine and cursor, so the
// pack screen never sends more requests than Collector Crypt's limit allows, and the browser never asks them directly.
import { address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { rpc } from "../lib/chain";
import { CC_API, CORE_PROGRAM, NETWORK, type Network } from "../lib/config";
import { type CoreVerdict, coreVerdict, type PullCounts, type TierShare } from "../lib/coreShare";
import { TIER_KEYS, type TierKey } from "../lib/packs";
import { chainReaders, chunk, METADATA_BATCH, readLegacyCard, readPnftCard } from "../lib/pnftCards";
import { WindowLimiter } from "./rateLimit";

export type PackCard = {
  address: string;
  name: string;
  /** Collector Crypt's full name, when it continues the on-chain one (which is cut at 32 characters). */
  fullName?: string;
  image: string | undefined;
  insuredValue: number | undefined;
  tier: string | undefined;
};
export type Pull = PackCard & { at: string | undefined };
export type Page<T> = { items: T[]; nextCursor: string | undefined };

const TIER_BY_PRIZE: Record<number, string> = { 1: "epic", 2: "rare", 3: "uncommon", 4: "common" };

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
const num = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

function parseJson(text: string): Record<string, unknown> {
  try {
    return obj(JSON.parse(text));
  } catch {
    return {};
  }
}

/** The full name Collector Crypt sends beside a cut one: only when it continues the on-chain name. */
function fullNameOf(name: string, ...candidates: unknown[]): string | undefined {
  const base = name.trim().toLowerCase();
  for (const c of candidates) {
    const full = str(c)?.trim();
    if (full && full.length > base.length && full.toLowerCase().startsWith(base)) return full;
  }
  return undefined;
}

const withFullName = (fullName: string | undefined) => (fullName ? { fullName } : {});

/** The cards of `GET /api/getNfts`, in the order the service sends them (highest insured value first). */
export function parsePackCards(text: string): Page<PackCard> {
  const body = parseJson(text);
  const list = Array.isArray(body.nfts) ? body.nfts : [];
  const items = list.flatMap((item): PackCard[] => {
    const n = obj(item);
    const addr = str(n.nft_address) ?? str(n.id);
    const name = str(n.name);
    if (!addr || !name) return [];
    return [
      {
        address: addr,
        name,
        ...withFullName(fullNameOf(name, n.description)),
        image: str(n.image),
        insuredValue: num(n.insured_value),
        tier: str(n.rarity),
      },
    ];
  });
  return { items, nextCursor: body.hasMore === true ? str(body.nextCursor) : undefined };
}

/** Collector Crypt's devnet test Cards: a name of only digits ("500") or one ending in "cnft" ("500 cnft"). */
export const isTestCard = (name: string) => /^\d+$/.test(name.trim()) || /cnft$/i.test(name.trim());

/** A page of What's inside: on devnet, the service's cards without its test Cards (a mainnet Card named "151" is real). */
export function parseListedCards(text: string, network: Network = NETWORK): Page<PackCard> {
  const page = parsePackCards(text);
  return network === "devnet" ? { ...page, items: page.items.filter((c) => !isTestCard(c.name)) } : page;
}

/** The pulls of `GET /api/getAllWinners`, newest first. The winner's wallet is dropped: nothing here shows it. */
export function parsePulls(text: string): Page<Pull> {
  const body = parseJson(text);
  const list = Array.isArray(body.data) ? body.data : [];
  const items = list.flatMap((item): Pull[] => {
    const r = obj(item);
    const nft = obj(r.nft);
    const content = obj(nft.content);
    const metadata = obj(content.metadata);
    const files = Array.isArray(content.files) ? content.files : [];
    const addr = str(nft.id) ?? str(r.nft_address);
    const name = str(metadata.name);
    if (!addr || !name) return [];
    return [
      {
        address: addr,
        name,
        ...withFullName(fullNameOf(name, metadata.description, metadata.json_name)),
        image: str(nft.image) ?? str(obj(files[0]).cc_cdn) ?? str(obj(content.links).image),
        insuredValue: num(r.insuredValue),
        tier: typeof r.prize_tier === "number" ? TIER_BY_PRIZE[r.prize_tier] : undefined,
        at: str(r.timestamp) ?? str(r.created_at),
      },
    ];
  });
  return { items, nextCursor: body.hasMore === true ? str(body.nextCursor) : undefined };
}

export type Limiter = { acquire: (maxWaitMs?: number) => Promise<void> };
type Deps = {
  now?: () => number;
  fetchFn?: typeof fetch;
  limiter?: Limiter;
  /** Keeps a refresh going after the answer has been sent (Next's `after`); by default it just runs. */
  background?: (work: Promise<unknown>) => void;
};

/**
 * Collector Crypt allows about 50 requests in ten minutes. The server splits that budget so one kind of request can never starve
 * another: the card pages a Player is looking at (What's inside, Latest pulls) and the live Core checks get 30 in ten minutes, the
 * background pack probes 3 an hour, and the rest is room for the pack list and its status. A shared budget let 35 probes hold a card page for a minute
 * (phone test 2026-11-26, defect 5).
 */
export const PAGE_BUDGET = 30;
export const ccLimiter = new WindowLimiter(PAGE_BUDGET, 600_000);
/** generatePack probes: at most three an hour. Each one that succeeds leaves an unpaid pending pack on Collector Crypt's side. */
export const PROBES_PER_HOUR = 3;
export const probeLimiter = new WindowLimiter(PROBES_PER_HOUR, 3_600_000);
const TTL_MS = 5 * 60_000;
/** A page this old is still better than a spinner: it is served at once while a fresh one is fetched. */
const STALE_MS = 6 * 3_600_000;
/** The longest a Player waits for a page nothing is known of: a wait for the budget longer than this answers "not now". */
export const MAX_PLAYER_WAIT_MS = 8_000;
/** A background refresh that failed is not tried again for this long. */
const RETRY_MS = 15_000;
const FETCH_TIMEOUT_MS = 15_000;
const pages = new Map<string, { at: number; page: Page<PackCard | Pull> }>();
/** One request per page at a time: a second visit asks the same fetch, not another slot of the budget. */
const inflight = new Map<string, Promise<Page<PackCard | Pull> | undefined>>();
const failedAt = new Map<string, number>();

async function fetchPage<T extends PackCard>(
  key: string,
  path: string,
  parse: (text: string) => Page<T>,
  deps: Deps,
  maxWaitMs: number | undefined,
): Promise<Page<T> | undefined> {
  const running = inflight.get(key);
  if (running) return running as Promise<Page<T> | undefined>;
  const now = (deps.now ?? Date.now)();
  const work = (async () => {
    try {
      await (deps.limiter ?? ccLimiter).acquire(maxWaitMs);
      const res = await (deps.fetchFn ?? fetch)(`${CC_API}${path}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return undefined;
      const page = parse(await res.text());
      // Only an answer with something in it is remembered, so a failure is asked again soon.
      if (page.items.length === 0) return undefined;
      pages.set(key, { at: now, page });
      return page;
    } catch {
      return undefined;
    }
  })().then((page) => {
    if (page) failedAt.delete(key);
    else failedAt.set(key, now);
    inflight.delete(key);
    return page;
  });
  inflight.set(key, work);
  return work as Promise<Page<T> | undefined>;
}

/**
 * A fresh page from the cache; an older one at once, with a refresh behind it; and only when nothing is known, a fetch the Player
 * waits for, for no longer than MAX_PLAYER_WAIT_MS of budget. (Waiting for the budget behind the Core checks held "Latest pulls"
 * for 93 seconds to 8.5 minutes in the phone test of 2026-11-27, defect 5.)
 */
async function cached<T extends PackCard>(
  key: string,
  path: string,
  parse: (text: string) => Page<T>,
  deps: Deps,
): Promise<Page<T> | undefined> {
  const now = (deps.now ?? Date.now)();
  const hit = pages.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.page as Page<T>;
  if (hit && now - hit.at < STALE_MS) {
    const tried = failedAt.get(key);
    if (!inflight.has(key) && !(tried !== undefined && now - tried < RETRY_MS))
      (deps.background ?? ((work) => void work))(fetchPage(key, path, parse, deps, undefined));
    return hit.page as Page<T>;
  }
  return fetchPage(key, path, parse, deps, MAX_PLAYER_WAIT_MS);
}

export const PAGE_SIZE = 20;

/** One page of the cards a machine holds, highest value first; undefined when the service cannot be read. */
export function packPage(code: string, cursor: string | undefined, deps: Deps = {}) {
  const c = encodeURIComponent(code);
  const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return cached(
    `cards|${code}|${cursor ?? ""}`,
    `/api/getNfts?code=${c}&limit=${PAGE_SIZE}${after}`,
    (text) => parseListedCards(text),
    deps,
  );
}

/** One page of a machine's latest pulls, newest first. */
export function pullsPage(code: string, cursor: string | undefined, deps: Deps = {}) {
  const c = encodeURIComponent(code);
  const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return cached(
    `pulls|${code}|${cursor ?? ""}`,
    `/api/getAllWinners?packType=${c}&count=${PAGE_SIZE}${after}`,
    parsePulls,
    deps,
  );
}

/** The program that owns each account, by address; undefined for an account that does not exist. */
export type OwnersOf = (addresses: string[]) => Promise<Map<string, string | undefined>>;

/** `getMultipleAccounts` takes at most 100 addresses a call: the list in batches, duplicates left out. */
export function batchesOf(addresses: string[], size = 100): string[][] {
  const unique = [...new Set(addresses)];
  const out: string[][] = [];
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size));
  return out;
}

/** Which of these mints are Collector Crypt pNFTs the program lends against (verified collection, an accepted rule set). */
export type PnftSupported = (mints: string[]) => Promise<Set<string>>;

export const pnftSupportedOnChain: PnftSupported = async (mints) => {
  const found = new Set<string>();
  for (const batch of chunk(mints, METADATA_BATCH)) {
    const metadata = await chainReaders.readMetadata(batch.map((m) => address(m)));
    metadata.forEach((data, i) => {
      const card = data ? readPnftCard(data) : undefined;
      if (card?.borrowable && card.mint === batch[i]) found.add(card.mint);
    });
  }
  return found;
};

/** Which of these mints are Collector Crypt legacy NFTs `deposit_legacy` accepts (token standard 0, verified collection). */
export const legacySupportedOnChain: PnftSupported = async (mints) => {
  const found = new Set<string>();
  for (const batch of chunk(mints, METADATA_BATCH)) {
    const metadata = await chainReaders.readMetadata(batch.map((m) => address(m)));
    metadata.forEach((data, i) => {
      const card = data ? readLegacyCard(data) : undefined;
      if (card && card.mint === batch[i]) found.add(card.mint);
    });
  }
  return found;
};

export const ownersOnChain: OwnersOf = async (addresses) => {
  const out = new Map<string, string | undefined>();
  for (const batch of batchesOf(addresses)) {
    const { value } = await rpc
      .getMultipleAccounts(
        batch.map((a) => address(a)),
        { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
      )
      .send();
    for (const [j, a] of batch.entries()) out.set(a, value[j]?.owner);
  }
  return out;
};

/**
 * The pulls of the winners feed by standard: `supported` is Core, `pnft` is counted apart because the feed does not say its rule
 * set, and `legacy` (the feed's `nft`) because it does not say its collection is verified.
 */
export type FeedCounts = PullCounts & { pnft: number; legacy: number };

/**
 * The standard of each pull in the winners feed: Core, pNFT (counted apart: the feed does not say which rule set a pNFT is
 * under, so the on-chain tier sample decides whether it counts), legacy ("nft", counted apart the same way), anything else ("cnft-core", for one), or not stated.
 * Undefined when the body is no feed.
 */
export function parsePullCounts(text: string): FeedCounts | undefined {
  const body = parseJson(text);
  if (!Array.isArray(body.data)) return undefined;
  const counts: FeedCounts = { supported: 0, pnft: 0, legacy: 0, unsupported: 0, unknown: 0 };
  for (const row of body.data) {
    const standard = obj(obj(row).nft).nft_standard;
    if (typeof standard !== "string" || standard.length === 0) counts.unknown++;
    else if (standard === "core") counts.supported++;
    else if (standard === "pnft") counts.pnft++;
    else if (standard === "nft") counts.legacy++;
    else {
      counts.unsupported++;
      if (standard.startsWith("cnft")) counts.compressed = (counts.compressed ?? 0) + 1;
    }
  }
  return counts;
}

type Verdicts = { at: number; verdict: CoreVerdict };
const verdicts = new Map<string, Verdicts>();
const refreshing = new Set<string>();
const DAY_MS = 24 * 3_600_000;
const TIER_SAMPLE = 100;

type CorePack = { code: string; odds: Partial<Record<TierKey, number>> };
type VerdictDeps = Deps & {
  owners?: OwnersOf;
  pnftSupported?: PnftSupported;
  /** Whether the Attestor lends against pNFTs now; when it does not, a pNFT is a Card the app cannot borrow against. */
  pnftEnabled?: boolean;
  /** Whether the Attestor lends against legacy NFTs now; when it does not, a legacy pull is a Card the app cannot borrow against. */
  legacyEnabled?: boolean;
  legacySupported?: PnftSupported;
  background?: (work: Promise<unknown>) => void;
};

async function fetchText(path: string, deps: Deps): Promise<string | undefined> {
  try {
    await (deps.limiter ?? ccLimiter).acquire();
    const res = await (deps.fetchFn ?? fetch)(`${CC_API}${path}`, { cache: "no-store" });
    return res.ok ? await res.text() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the evidence and decides: the last 50 pulls first (one request); when fewer than 20 state their standard, a
 * sample of each tier is read and each card's account checked on chain (four requests and the RPC). Undefined when
 * something needed could not be read: a failed read is unknown, never a decision.
 */
async function evaluate(pack: CorePack, deps: VerdictDeps): Promise<CoreVerdict | undefined> {
  const code = encodeURIComponent(pack.code);
  const winnersText = await fetchText(`/api/getAllWinners?packType=${code}&count=50`, deps);
  if (winnersText === undefined) return undefined;
  const feed = parsePullCounts(winnersText);
  const pnftOn = deps.pnftEnabled === true;
  const legacyOn = deps.legacyEnabled === true;
  const pnftPulls = feed?.pnft ?? 0;
  const legacyPulls = feed?.legacy ?? 0;
  // With loans off, a pNFT or legacy pull is one the app cannot borrow against. With them on it counts only once the tier sample
  // has found such Cards of this pack that the program accepts, so the feed alone never decides for one.
  const pulls: PullCounts | undefined = feed && {
    supported: feed.supported,
    unsupported: feed.unsupported + (pnftOn ? 0 : pnftPulls) + (legacyOn ? 0 : legacyPulls),
    unknown: feed.unknown,
    ...(feed.compressed ? { compressed: feed.compressed } : {}),
  };
  if ((!pnftOn || pnftPulls === 0) && (!legacyOn || legacyPulls === 0)) {
    const first = coreVerdict({ pulls, odds: pack.odds });
    if (first.method === "pulls") return first;
  }

  const samples = await Promise.all(
    TIER_KEYS.map(async (tier) => {
      const text = await fetchText(`/api/getNfts?code=${code}&rarity=${tier}&limit=${TIER_SAMPLE}`, deps);
      return text === undefined
        ? undefined
        : { tier, addresses: parsePackCards(text).items.map((c) => c.address) };
    }),
  );
  if (samples.some((s) => s === undefined)) return undefined;
  const found = samples.flatMap((s) => (s ? [s] : []));
  let owners: Map<string, string | undefined>;
  let pnfts: Set<string>;
  let legacies: Set<string>;
  try {
    const all = found.flatMap((s) => s.addresses);
    owners = await (deps.owners ?? ownersOnChain)(all);
    // A card the Token program owns is a mint: it counts only when its Metadata makes it a Collector Crypt pNFT or legacy NFT we accept.
    const mints = [...new Set(all)].filter((a) => owners.get(a) === TOKEN_PROGRAM_ADDRESS);
    pnfts =
      !pnftOn || mints.length === 0 ? new Set() : await (deps.pnftSupported ?? pnftSupportedOnChain)(mints);
    legacies =
      !legacyOn || mints.length === 0
        ? new Set()
        : await (deps.legacySupported ?? legacySupportedOnChain)(mints);
  } catch {
    return undefined;
  }
  const tiers: TierShare[] = found.map((s) => ({
    tier: s.tier,
    supported: s.addresses.filter((a) => owners.get(a) === CORE_PROGRAM || pnfts.has(a) || legacies.has(a))
      .length,
    n: s.addresses.length,
  }));
  const confirmedPnft = pnftOn && pnfts.size > 0;
  const confirmedLegacy = legacyOn && legacies.size > 0;
  // A pull of either kind the sample did not confirm is counted apart: some of what the figure calls unsupported may be borrowable.
  const unconfirmed =
    (pnftOn && !confirmedPnft ? pnftPulls : 0) + (legacyOn && !confirmedLegacy ? legacyPulls : 0);
  const decided: PullCounts | undefined = pulls && {
    ...pulls,
    supported: pulls.supported + (confirmedPnft ? pnftPulls : 0) + (confirmedLegacy ? legacyPulls : 0),
    ...(confirmedPnft && confirmedLegacy ? {} : { unconfirmedPnft: unconfirmed }),
  };
  const verdict = coreVerdict({ pulls: decided, tiers, odds: pack.odds });
  return verdict.method === "unknown" ? undefined : verdict;
}

/**
 * Whether a machine's pulls are mostly Cards we can hold, and the Core share, kept for a day. A verdict older than a
 * day is still served at once while a refresh runs in the background; a refresh that fails changes nothing. Only a
 * verdict read from the service and the chain is stored, so unknown is returned as undefined and never stored.
 */
export async function machineVerdict(
  pack: CorePack,
  deps: VerdictDeps = {},
): Promise<CoreVerdict | undefined> {
  const now = (deps.now ?? Date.now)();
  const key = `${pack.code}|${deps.pnftEnabled === true ? "pnft" : "core"}|${deps.legacyEnabled === true ? "legacy" : "plain"}`;
  const known = verdicts.get(key);
  if (known && now - known.at < DAY_MS) return known.verdict;
  if (known) {
    if (!refreshing.has(key)) {
      refreshing.add(key);
      const work = evaluate(pack, deps)
        .then((v) => {
          if (v) verdicts.set(key, { at: now, verdict: v });
        })
        .catch(() => undefined)
        .finally(() => refreshing.delete(key));
      (deps.background ?? ((w) => void w))(work);
    }
    return known.verdict;
  }
  const verdict = await evaluate(pack, deps);
  if (verdict) verdicts.set(key, { at: now, verdict });
  return verdict;
}

export function forgetPackPages(): void {
  pages.clear();
  inflight.clear();
  failedAt.clear();
  verdicts.clear();
  refreshing.clear();
}
