// What a pack holds and what it paid out lately, from Collector Crypt's own keyless endpoints: `getNfts` (the cards a
// machine holds, highest insured value first) and `getAllWinners` (its pulls, newest first). Both answer with
// text/plain, so the body is parsed by hand. Every page is kept five minutes per machine and cursor, in this instance and
// in the shared store every instance reads, and an older copy is served while a fresh one is read behind; the browser
// never asks Collector Crypt directly.

import { TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import { address } from "@solana/kit";
import { rpc } from "../lib/chain";
import { CORE_PROGRAM, NETWORK, type Network } from "../lib/config";
import { type CoreVerdict, coreVerdict, type PullCounts, type TierShare } from "../lib/coreShare";
import { inGroups } from "../lib/inGroups";
import { TIER_KEYS, type TierKey } from "../lib/packs";
import { chainReaders, chunk, METADATA_BATCH, readLegacyCard, readPnftCard } from "../lib/pnftCards";
import { sharedWindow, type WindowOptions } from "./rateLimit";
import { KEEP_SECONDS, type KeptPage, type PageStore, sharedPages } from "./sharedPages";
import { vaultApi } from "./vaultApi";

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
  if (typeof v === "string" && !v.trim()) return undefined;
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

function fullNameOf(name: string, ...candidates: unknown[]): string | undefined {
  const base = name.trim().toLowerCase();
  for (const c of candidates) {
    const full = str(c)?.trim();
    if (full && full.length > base.length && full.toLowerCase().startsWith(base)) return full;
  }
  return undefined;
}

const withFullName = (fullName: string | undefined) => (fullName ? { fullName } : {});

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

export const isTestCard = (name: string) => /^\d+$/.test(name.trim()) || /cnft$/i.test(name.trim());

export function parseListedCards(text: string, network: Network = NETWORK): Page<PackCard> {
  const page = parsePackCards(text);
  return network === "devnet" ? { ...page, items: page.items.filter((c) => !isTestCard(c.name)) } : page;
}

const pullsOf = (body: Record<string, unknown>): Page<Pull> => {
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
};

export const parsePulls = (text: string): Page<Pull> => pullsOf(parseJson(text));

export type Limiter = { acquire: (maxWaitMs?: number) => Promise<void> };
type AnyPage = Page<PackCard | Pull>;
type Deps = {
  now?: () => number;
  fetchFn?: typeof fetch;
  limiter?: Limiter;
  store?: PageStore<AnyPage>;
  onFreshFor?: (seconds: number) => void;
  background?: (work: Promise<unknown>) => void;
};

/**
 * Reads of Collector Crypt's cards and pulls in ten minutes, counted once for every instance. Their docs name no limit
 * for these reads; on 2026-12-05 both hosts served 300 in one minute from one address without refusing any.
 */
export const PAGE_BUDGET = 300;
export const ccLimiter = sharedWindow("cc-reads", { max: PAGE_BUDGET, windowMs: 600_000 });
/** A machine's verdict reads up to five pages and has a budget of its own, so it never starves a machine's cards. */
export const verdictLimiter = sharedWindow("cc-verdicts", { max: PAGE_BUDGET, windowMs: 600_000 });
/**
 * generatePack probes: at most three an hour, counted once for every instance. Each one that succeeds leaves an unpaid
 * pending pack on Collector Crypt's side, so when the shared count cannot be reached no probe is sent.
 */
export const PROBES_PER_HOUR = 3;
export const probeBudget = (options: Omit<WindowOptions, "unreachable"> = {}) =>
  sharedWindow(
    "cc-probes",
    { max: PROBES_PER_HOUR, windowMs: 3_600_000 },
    { ...options, unreachable: "refuse" },
  );
export const probeLimiter = probeBudget();
const TTL_MS = 5 * 60_000;
const STALE_MS = KEEP_SECONDS * 1000;
export const MAX_PLAYER_WAIT_MS = 8_000;
const RETRY_MS = 15_000;
const FETCH_TIMEOUT_MS = 15_000;
const pages = new Map<string, KeptPage<AnyPage>>();
const inflight = new Map<string, Promise<Page<PackCard | Pull> | undefined>>();
const failedAt = new Map<string, number>();

async function fetchPage<T extends PackCard>(
  key: string,
  path: string,
  parse: (text: string) => Page<T> | undefined,
  deps: Deps,
  maxWaitMs: number | undefined,
): Promise<Page<T> | undefined> {
  const running = inflight.get(key);
  if (running) return running as Promise<Page<T> | undefined>;
  const now = (deps.now ?? Date.now)();
  const work = (async () => {
    try {
      await (deps.limiter ?? ccLimiter).acquire(maxWaitMs);
      const res = await vaultApi({ fetchFn: deps.fetchFn })(path, {
        cache: "no-store",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return undefined;
      const page = parse(await res.text());
      if (!page) return undefined;
      pages.set(key, { at: now, page });
      await deps.store?.put(key, { at: now, page }).catch(() => undefined);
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

/** This instance's copy while it is fresh, else the newer of it and the shared store's. */
async function newestCopy(
  key: string,
  now: number,
  store: Deps["store"],
): Promise<KeptPage<AnyPage> | undefined> {
  const mine = pages.get(key);
  if (mine && now - mine.at < TTL_MS) return mine;
  const theirs = await store?.get(key).catch(() => undefined);
  if (!theirs || (mine && mine.at >= theirs.at)) return mine;
  pages.set(key, theirs);
  return theirs;
}

async function cached<T extends PackCard>(
  key: string,
  path: string,
  parse: (text: string) => Page<T> | undefined,
  deps: Deps,
): Promise<Page<T> | undefined> {
  const now = (deps.now ?? Date.now)();
  deps = { ...deps, store: deps.store ?? sharedPages() };
  const hit = await newestCopy(key, now, deps.store);
  if (hit && now - hit.at < STALE_MS) deps.onFreshFor?.(Math.floor((hit.at + TTL_MS - now) / 1000));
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

/** A cards list with nothing in it counts as a failure, so it is asked again soon. */
const nonEmpty = <T>(page: Page<T>) => (page.items.length === 0 ? undefined : page);

/**
 * An empty list of pulls is a real answer (a machine nobody has pulled from yet) only when the body says
 * `success: true` and does not say `hasMore: true`. Any other body with no pulls (not a list, `success` missing or
 * false, more pages to come, or rows that cannot be read) counts as a failure. A page with pulls is accepted as before.
 */
function parseAnsweredPulls(text: string): Page<Pull> | undefined {
  const body = parseJson(text);
  if (!Array.isArray(body.data)) return undefined;
  const page = pullsOf(body);
  if (page.items.length > 0) return page;
  return body.data.length === 0 && body.success === true && body.hasMore !== true ? page : undefined;
}

export function packPage(code: string, cursor: string | undefined, deps: Deps = {}) {
  const c = encodeURIComponent(code);
  const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return cached(
    `cards|${code}|${cursor ?? ""}`,
    `/api/getNfts?code=${c}&limit=${PAGE_SIZE}${after}`,
    (text) => nonEmpty(parseListedCards(text)),
    deps,
  );
}

export function pullsPage(code: string, cursor: string | undefined, deps: Deps = {}) {
  const c = encodeURIComponent(code);
  const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return cached(
    `pulls|${code}|${cursor ?? ""}`,
    `/api/getAllWinners?packType=${c}&count=${PAGE_SIZE}${after}`,
    parseAnsweredPulls,
    deps,
  );
}

export type OwnersOf = (addresses: string[]) => Promise<Map<string, string | undefined>>;

/** `getMultipleAccounts` takes at most 100 addresses a call: the list in batches, duplicates left out. */
export function batchesOf(addresses: string[], size = 100): string[][] {
  const unique = [...new Set(addresses)];
  const out: string[][] = [];
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size));
  return out;
}

export type PnftSupported = (mints: string[]) => Promise<Set<string>>;

/** Batched RPC reads in flight at once, so a big pack does not trip the provider's rate limit. */
const RPC_AT_ONCE = 4;

async function tokenStandardsOnChain(
  mints: string[],
  readPnft: boolean,
  readLegacy: boolean,
): Promise<{ pnfts: Set<string>; legacies: Set<string> }> {
  const pnfts = new Set<string>();
  const legacies = new Set<string>();
  if (mints.length === 0 || (!readPnft && !readLegacy)) return { pnfts, legacies };
  const results = await inGroups(chunk(mints, METADATA_BATCH), RPC_AT_ONCE, async (batch) => ({
    batch,
    metadata: await chainReaders.readMetadata(batch.map((m) => address(m))),
  }));
  for (const { batch, metadata } of results) {
    metadata.forEach((data, i) => {
      if (!data) return;
      if (readPnft) {
        const card = readPnftCard(data);
        if (card?.borrowable && card.mint === batch[i]) pnfts.add(card.mint);
      }
      if (readLegacy) {
        const card = readLegacyCard(data);
        if (card && card.mint === batch[i]) legacies.add(card.mint);
      }
    });
  }
  return { pnfts, legacies };
}

export const pnftSupportedOnChain: PnftSupported = async (mints) =>
  (await tokenStandardsOnChain(mints, true, false)).pnfts;

export const legacySupportedOnChain: PnftSupported = async (mints) =>
  (await tokenStandardsOnChain(mints, false, true)).legacies;

export const ownersOnChain: OwnersOf = async (addresses) => {
  const out = new Map<string, string | undefined>();
  const results = await inGroups(batchesOf(addresses), RPC_AT_ONCE, async (batch) => {
    const { value } = await rpc
      .getMultipleAccounts(
        batch.map((a) => address(a)),
        { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
      )
      .send();
    return { batch, value };
  });
  for (const { batch, value } of results) {
    for (const [j, a] of batch.entries()) out.set(a, value[j]?.owner);
  }
  return out;
};

/** `compressedLendable`: the `cnft-core` pulls, the only compressed kind the Attestor lends against. */
export type FeedCounts = PullCounts & { pnft: number; legacy: number; compressedLendable?: number };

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
      if (standard === "cnft-core") counts.compressedLendable = (counts.compressedLendable ?? 0) + 1;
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
  pnftEnabled?: boolean;
  legacyEnabled?: boolean;
  /** The server lends against compressed Cards: the feed's compressed pulls count as supported. */
  compressedEnabled?: boolean;
  legacySupported?: PnftSupported;
  background?: (work: Promise<unknown>) => void;
};

async function fetchText(path: string, deps: Deps): Promise<string | undefined> {
  try {
    await (deps.limiter ?? verdictLimiter).acquire();
    const res = await vaultApi({ fetchFn: deps.fetchFn })(path, { cache: "no-store" });
    return res.ok ? await res.text() : undefined;
  } catch {
    return undefined;
  }
}

async function evaluate(pack: CorePack, deps: VerdictDeps): Promise<CoreVerdict | undefined> {
  const code = encodeURIComponent(pack.code);
  const winnersText = await fetchText(`/api/getAllWinners?packType=${code}&count=50`, deps);
  if (winnersText === undefined) return undefined;
  const feed = parsePullCounts(winnersText);
  const pnftOn = deps.pnftEnabled === true;
  const legacyOn = deps.legacyEnabled === true;
  const pnftPulls = feed?.pnft ?? 0;
  const legacyPulls = feed?.legacy ?? 0;
  // A compressed pull has no account, so the tier sample below cannot confirm one: the feed's count is all there is.
  const compressedPulls = deps.compressedEnabled === true ? (feed?.compressedLendable ?? 0) : 0;
  const pulls: PullCounts | undefined = feed && {
    supported: feed.supported + compressedPulls,
    unsupported: feed.unsupported - compressedPulls + (pnftOn ? 0 : pnftPulls) + (legacyOn ? 0 : legacyPulls),
    unknown: feed.unknown,
    ...(feed.compressed && compressedPulls === 0 ? { compressed: feed.compressed } : {}),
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
    const mints = [...new Set(all)].filter((a) => owners.get(a) === TOKEN_PROGRAM_ADDRESS);
    if (pnftOn && legacyOn && !deps.pnftSupported && !deps.legacySupported) {
      ({ pnfts, legacies } = await tokenStandardsOnChain(mints, true, true));
    } else {
      [pnfts, legacies] = await Promise.all([
        !pnftOn || mints.length === 0
          ? new Set<string>()
          : (deps.pnftSupported ?? pnftSupportedOnChain)(mints),
        !legacyOn || mints.length === 0
          ? new Set<string>()
          : (deps.legacySupported ?? legacySupportedOnChain)(mints),
      ]);
    }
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

export async function machineVerdict(
  pack: CorePack,
  deps: VerdictDeps = {},
): Promise<CoreVerdict | undefined> {
  const now = (deps.now ?? Date.now)();
  const key = `${pack.code}|${deps.pnftEnabled === true ? "pnft" : "core"}|${deps.legacyEnabled === true ? "legacy" : "plain"}|${deps.compressedEnabled === true ? "compressed" : "leafless"}`;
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
