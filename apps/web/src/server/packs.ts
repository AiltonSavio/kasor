import { NETWORK, type Network, PROBE_ADDRESS } from "../lib/config";
import type { CoreVerdict } from "../lib/coreShare";
import { networkHides } from "../lib/hidden";
import {
  listableMachines,
  listableOwnMachines,
  offeredPacks,
  type Pack,
  packMix,
  packPolicy,
} from "../lib/packs";
import { attestorCapabilities } from "./attestor";
import { sharedObjects } from "./host";
import { type Limiter, machineVerdict, probeLimiter } from "./packCards";
import { checkedInVerdict } from "./packCoreVerdicts";
import { stockIsCurrent } from "./packSplit/pricing";
import {
  logProbe,
  mergeProbes,
  type Probe,
  type SharedProbes,
  saveProbes,
  startingProbes,
} from "./probeStore";
import { type StockSource, stockSource } from "./stockSource";
import { vaultApi } from "./vaultApi";

let cache: Map<string, Probe> = startingProbes(NETWORK);
let persist = NETWORK === "devnet";
const remember = (code: string, probe: Probe) => {
  cache.set(code, probe);
  if (persist) saveProbes(NETWORK, cache);
};
const probing = new Set<string>();
const EMPTY_RECHECK_MS = 6 * 3_600_000;
const AT_ONCE = 4;

export const needsProbe = (p: Probe | undefined, now: number) =>
  p === undefined || (!p.rippable && now - p.at >= EMPTY_RECHECK_MS);

export async function probeMachine(
  code: string,
  fetchFn: typeof fetch = fetch,
  limiter: Limiter = probeLimiter,
  maxWaitMs?: number,
): Promise<boolean | undefined> {
  try {
    await limiter.acquire(maxWaitMs);
    const res = await vaultApi({ fetchFn })("/api/generatePack", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerAddress: PROBE_ADDRESS, packType: code, turbo: false }),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as {
      memo?: unknown;
      details?: unknown;
      error?: unknown;
    };
    if (typeof body.memo === "string") return true;
    const text = `${String(body.details ?? "")} ${String(body.error ?? "")}`;
    if (/machine is (empty|low|off)/i.test(text)) return false;
    return undefined;
  } catch {
    return undefined;
  }
}

export async function readClosed(fetchFn: typeof fetch = fetch): Promise<Set<string> | undefined> {
  try {
    const res = await vaultApi({ fetchFn })("/api/status", { cache: "no-store" });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { gachas?: { code?: unknown; status?: unknown }[] };
    if (!Array.isArray(body.gachas)) return undefined;
    return new Set(
      body.gachas.flatMap((g) => (typeof g.code === "string" && g.status === "closed" ? [g.code] : [])),
    );
  } catch {
    return undefined;
  }
}

export type Evaluation = { packs: Pack[]; complete: boolean };

export async function evaluatePacks(
  options: {
    now?: () => number;
    fetchFn?: typeof fetch;
    limiter?: Limiter;
    background?: (work: Promise<unknown>) => void;
    network?: Network;
    requireStatus?: boolean;
    coreVerdict?: (pack: Pack) => Promise<CoreVerdict | undefined>;
    isCoreMachine?: (code: string) => Promise<boolean | undefined>;
    probes?: () => SharedProbes | undefined;
    /** Where each pack's stock reading, and so its contents and name, comes from. */
    stock?: StockSource;
  } = {},
): Promise<Evaluation> {
  const network = options.network ?? NETWORK;
  const policy = packPolicy(network);
  const now = (options.now ?? Date.now)();
  const shared = policy.probe ? (options.probes ?? (() => sharedObjects()?.probes))() : undefined;
  if (shared) learn(options.requireStatus ? await shared.read() : await shared.read().catch(() => undefined));
  const fetchFn = options.fetchFn ?? fetch;
  const own = policy.machines === "own";
  const res = await vaultApi({ fetchFn, network })(own ? "/api/v1/machines" : "/api/machines", {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`The vault's machine list answered ${res.status}`);
  const body = await res.json();
  const stock = options.stock ?? (await stockSource());
  const stockOf = (code: string) => stock.stock(code);
  const list = own ? listableOwnMachines(body, stockOf) : listableMachines(body, network, stockOf);
  let capabilities: ReturnType<typeof attestorCapabilities> | undefined;
  const verdictOf =
    options.coreVerdict ??
    (options.isCoreMachine
      ? async (pack: Pack): Promise<CoreVerdict | undefined> => {
          const core = await options.isCoreMachine?.(pack.code);
          return core === undefined ? undefined : { shown: core, share: core ? 1 : 0, method: "pulls" };
        }
      : async (pack: Pack) => {
          capabilities ??= attestorCapabilities();
          const {
            pnft: pnftEnabled,
            legacy: legacyEnabled,
            compressed: compressedEnabled,
          } = await capabilities;
          return (
            (legacyEnabled || compressedEnabled
              ? undefined
              : checkedInVerdict(network, pack.code, pnftEnabled)) ??
            machineVerdict(
              { code: pack.code, odds: Object.fromEntries(pack.tiers.map((t) => [t.key, t.odds])) },
              { now: () => now, fetchFn, pnftEnabled, legacyEnabled, compressedEnabled },
            )
          );
        });
  // The vault's open switch covers its own machines; ours say whether they sell in their own list.
  const closed = own ? new Set<string>() : await readClosed(fetchFn);
  const verdicts = new Map<string, CoreVerdict>();
  if (!closed && options.requireStatus) throw new Error("The vault's machine status is unavailable");
  let complete = true;
  const rippable = new Set<string>();
  const check = async (pack: Pack) => {
    const verdict = networkHides(network, "borrow") ? EVERY_CARD : await verdictOf(pack);
    if (verdict === undefined || verdict.shown === undefined) {
      if (options.requireStatus) console.warn("Pack eligibility unavailable", pack.code);
      complete = false;
      return;
    }
    if (!verdict.shown) return;
    verdicts.set(pack.code, verdict);
    if (closed?.has(pack.code)) return;
    const known = cache.get(pack.code);
    if (!policy.probe) {
      if (!(known && !known.rippable && !needsProbe(known, now))) rippable.add(pack.code);
      return;
    }
    if (known?.rippable) rippable.add(pack.code);
    if (!needsProbe(known, now)) return;
    if (!probing.has(pack.code)) {
      probing.add(pack.code);
      // A machine first becomes an offer once it passes its probe. Previously refused machines stay
      // closed while that discovery runs under its separate hourly budget.
      const work = probeMachine(pack.code, fetchFn, options.limiter, options.requireStatus ? 0 : undefined)
        .then((answer) => {
          if (persist)
            logProbe(network, pack.code, answer === undefined ? "unknown" : answer ? "rips" : "empty or off");
          if (answer === true) markRippable(pack.code, now);
          if (answer === false) markEmpty(pack.code, now);
          if (answer !== undefined)
            return shared?.record(pack.code, { rippable: answer, at: now }).catch(() => undefined);
        })
        .finally(() => probing.delete(pack.code));
      (options.background ?? ((w) => void w.catch(() => undefined)))(work);
    }
  };
  const queue = [...list];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let pack = queue.shift(); pack; pack = queue.shift()) await check(pack);
    }),
  );
  const chosen = offeredPacks(list, rippable).map((p) => {
    const verdict = verdicts.get(p.code);
    return {
      ...p,
      coreShare: verdict?.share,
      coreShareFrom: verdict?.method === "pulls" || verdict?.method === "odds" ? verdict.method : undefined,
      unsupportedObserved: verdict?.unsupportedObserved,
      compressedOnly: verdict?.compressedOnly,
      includesUnconfirmed: verdict?.includesUnconfirmed,
    };
  });
  // A pack with no reading, one that no longer describes it, or one taken before Cards were counted by franchise is
  // read again, so its contents and name follow its stock.
  for (const pack of chosen) {
    const reading = stock.stock(pack.code);
    if (!reading || !stockIsCurrent(pack, reading) || !packMix(pack, reading)) stock.stale(pack.code);
  }
  return { packs: chosen, complete };
}

export async function listPacks(options: Parameters<typeof evaluatePacks>[0] = {}): Promise<Pack[]> {
  return (await evaluatePacks(options)).packs;
}

type Options = Parameters<typeof evaluatePacks>[0];
type CachedList = {
  good?: { packs: Pack[]; at: number };
  running?: Promise<Evaluation>;
  /** What this list sets over the caller's options. */
  over: Partial<Options>;
};
const FRESH_MS = 60_000;

/** No standard restriction or share estimate when listing every open Pack. */
const EVERY_CARD: CoreVerdict = { shown: true, method: "unknown" };

/** The screens apply the lending requirement only where Borrow is offered. */
const lending: CachedList = { over: {} };
/** Every pack that is open, for the server's own work (Pack Split, the price of a paid pack). */
const open: CachedList = { over: { coreVerdict: async () => EVERY_CARD } };
const lists = [lending, open];

function evaluateOnce(list: CachedList, options: Options, now: number): Promise<Evaluation> {
  list.running ??= evaluatePacks({ ...options, ...list.over })
    .then((result) => {
      if (result.complete) list.good = { packs: result.packs, at: now };
      return result;
    })
    .finally(() => {
      list.running = undefined;
    });
  return list.running;
}

export async function currentPacks(options: Options = {}): Promise<Pack[]> {
  return (await readPacks(lending, options)).packs;
}

export async function completePacks(options: Options = {}): Promise<Pack[]> {
  const result = await readPacks(lending, options);
  if (!result.complete) throw new Error("the pack list is incomplete");
  return result.packs;
}

/**
 * Every open pack Collector Crypt sells, whether or not this server can lend against its Cards: what a split may open on
 * and a paid pack is priced from. A server without the Attestor's key (the sandbox's origin) would otherwise refuse the
 * packs the screens show.
 */
export async function openPacks(options: Options = {}): Promise<Pack[]> {
  return (await readPacks(open, options)).packs;
}

/**
 * The open packs for a purchase. A hold is given on what this list says a pack's odds and contents are, so a copy two
 * minutes old is read from the vault again first, and a vault that does not answer sells nothing.
 */
export async function packsForPurchase(options: Options = {}): Promise<Pack[]> {
  const now = (options.now ?? Date.now)();
  if (open.good && now - open.good.at < 2 * FRESH_MS) return (await readPacks(open, options)).packs;
  return (await evaluateOnce(open, options, now)).packs;
}

async function readPacks(list: CachedList, options: Options = {}): Promise<Evaluation> {
  const now = (options.now ?? Date.now)();
  if (list.good) {
    if (now - list.good.at >= FRESH_MS) void evaluateOnce(list, options, now).catch(() => undefined);
    return { packs: list.good.packs, complete: true };
  }
  return evaluateOnce(list, options, now);
}

export function forgetPackList(): void {
  for (const list of lists) {
    list.good = undefined;
    list.running = undefined;
  }
  probing.clear();
}

export function forgetProbes(answers: Record<string, Probe> = {}): void {
  persist = false;
  cache = new Map(Object.entries(answers));
  probing.clear();
}

/** Answers other instances found, where newer than this instance's own. */
function learn(table: Record<string, Probe> | undefined): void {
  cache = mergeProbes(Object.fromEntries(cache), table);
}

function markRippable(code: string, now: number): void {
  const before = cache.get(code);
  remember(code, { rippable: true, at: now });
  if (before?.rippable) return;
  for (const list of lists) if (list.good) list.good = { ...list.good, at: 0 };
}

export function markEmpty(code: string, now = Date.now()): void {
  remember(code, { rippable: false, at: now });
  for (const list of lists)
    if (list.good) list.good = { packs: list.good.packs.filter((p) => p.code !== code), at: 0 };
}
