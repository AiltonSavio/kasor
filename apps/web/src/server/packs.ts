// The pack list: Collector Crypt's machines, narrowed to the ones that can be ripped right now.
// - Switched off: read-only, from GET /api/status (a machine "closed" there answers generatePack with "Machine is off").
// - Empty: no read-only signal exists (devnet's pokemon_250 is "open" with stock in every tier and answers "Machine is empty"), so
//   a machine with no known answer, or one last found empty more than six hours ago, is asked with an unpaid `generatePack` from
//   one fixed address, in the background, at most three times an hour (`probeLimiter`). A machine known to rip is never asked
//   again: a rip that finds it empty or off says so before any payment and records it (`markEmpty`).
// Answers persist across restarts (probeStore). Devnet only: a mainnet build sends no made-up pack requests (see `packPolicy`).
import { CC_API, NETWORK, type Network, PROBE_ADDRESS } from "../lib/config";
import type { CoreVerdict } from "../lib/coreShare";
import { listableMachines, offeredPacks, type Pack, packPolicy } from "../lib/packs";
import { attestorCapabilities } from "./attestor";
import { type Limiter, machineVerdict, probeLimiter } from "./packCards";
import { checkedInFranchise, checkedInVerdict } from "./packCoreVerdicts";
import { logProbe, type Probe, saveProbes, startingProbes } from "./probeStore";

/** The probes' answers, seeded from the last known ones (checked-in and saved) so a restart offers what was known to rip. */
let cache: Map<string, Probe> = startingProbes(NETWORK);
/** Whether answers are kept for the next start; a test's own answers never are. */
let persist = NETWORK === "devnet";
const remember = (code: string, probe: Probe) => {
  cache.set(code, probe);
  if (persist) saveProbes(NETWORK, cache);
};
/** Machines with a probe under way, so one machine is never asked twice at once. */
const probing = new Set<string>();
/** A machine last found empty is asked again after this long: restocks are rare, and an empty answer makes no pending pack. */
const EMPTY_RECHECK_MS = 6 * 3_600_000;
/** How many machines are checked at once: enough for a quick list, few enough not to burst the service's limit. */
const AT_ONCE = 4;

/** Whether a machine should be asked: never answered, or last found empty long enough ago. A machine known to rip never is. */
export const needsProbe = (p: Probe | undefined, now: number) =>
  p === undefined || (!p.rippable && now - p.at >= EMPTY_RECHECK_MS);

/**
 * True when generatePack answers with a transaction; false when the machine says it is empty, low or off; undefined when it could
 * not be asked, including "Too many pending packs" (the fixed address's unpaid packs not yet expired): the last known answer stands.
 */
export async function probeMachine(
  code: string,
  fetchFn: typeof fetch = fetch,
  limiter: Limiter = probeLimiter,
): Promise<boolean | undefined> {
  try {
    await limiter.acquire();
    const res = await fetchFn(`${CC_API}/api/generatePack`, {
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

/** The machines Collector Crypt marks "closed" in GET /api/status (switched off); undefined when the status cannot be read. */
export async function readClosed(fetchFn: typeof fetch = fetch): Promise<Set<string> | undefined> {
  try {
    const res = await fetchFn(`${CC_API}/api/status`, { cache: "no-store" });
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

/**
 * The offered packs, and whether every question that decides them was answered. A Core check that could not be read
 * leaves its machine out for now and makes the evaluation incomplete, so the caller never keeps it as the good list.
 */
export async function evaluatePacks(
  options: {
    now?: () => number;
    fetchFn?: typeof fetch;
    /** Spaces the probes under their share of Collector Crypt's limit; tests pass one that never waits. */
    limiter?: Limiter;
    /** Where a background probe runs; tests collect them to wait for the answers. */
    background?: (work: Promise<unknown>) => void;
    network?: Network;
    /** The machine's Core verdict (share of its pulls that are Core, and whether it is shown). Undefined is unknown. */
    coreVerdict?: (pack: Pack) => Promise<CoreVerdict | undefined>;
    /** Shorthand for tests: every card Core or not. */
    isCoreMachine?: (code: string) => Promise<boolean | undefined>;
  } = {},
): Promise<Evaluation> {
  const network = options.network ?? NETWORK;
  const policy = packPolicy(network);
  const now = (options.now ?? Date.now)();
  const fetchFn = options.fetchFn ?? fetch;
  const res = await fetchFn(`${CC_API}/api/machines`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Collector Crypt's machine list answered ${res.status}`);
  const body = await res.json();
  // A machine whose cards are not mostly its franchise is offered as a Mixed Pack (checked-in contents, `pnpm pack-core`).
  const list = listableMachines(body, network, (code) => checkedInFranchise(network, code));
  const verdictOf =
    options.coreVerdict ??
    (options.isCoreMachine
      ? async (pack: Pack): Promise<CoreVerdict | undefined> => {
          const core = await options.isCoreMachine?.(pack.code);
          return core === undefined ? undefined : { shown: core, share: core ? 1 : 0, method: "pulls" };
        }
      : async (pack: Pack) => {
          const { pnft: pnftEnabled, legacy } = await attestorCapabilities();
          const legacyEnabled = legacy === true;
          // The checked-in verdict first, so a cold start sends no Core checks; a machine it does not list is checked live. The
          // checked-in ones do not count legacy NFTs, so with those lent against every machine is checked live.
          return (
            (legacyEnabled ? undefined : checkedInVerdict(network, pack.code, pnftEnabled)) ??
            machineVerdict(
              { code: pack.code, odds: Object.fromEntries(pack.tiers.map((t) => [t.key, t.odds])) },
              { now: () => now, fetchFn, pnftEnabled, legacyEnabled },
            )
          );
        });
  // Which machines are switched off, from one read-only request; unknown (undefined) when it could not be read.
  const closed = await readClosed(fetchFn);
  const verdicts = new Map<string, CoreVerdict>();
  let complete = true;
  const rippable = new Set<string>();
  // Every machine is decided on its own; a few at a time, so a cold list is quick without bursting the service's limit.
  const check = async (pack: Pack) => {
    // A pull we cannot hold is a pack where Borrow and trade never appears: such a machine is skipped before it is probed.
    const verdict = await verdictOf(pack);
    if (verdict === undefined || verdict.shown === undefined) {
      complete = false;
      return;
    }
    if (!verdict.shown) return;
    verdicts.set(pack.code, verdict);
    // Switched off, read-only from /api/status: hidden, and never probed.
    if (closed?.has(pack.code)) return;
    const known = cache.get(pack.code);
    if (!policy.probe) {
      // No probe request goes to the service: stock decides, and a machine a rip found empty is skipped for a while.
      if (!(known && !known.rippable && !needsProbe(known, now))) rippable.add(pack.code);
      return;
    }
    // The list never waits for a probe: a machine is offered by its last known answer, and one never probed stays hidden until a
    // probe says it rips. A machine with no answer, or found empty six hours ago, is asked in the background (at most three an hour).
    if (known?.rippable) rippable.add(pack.code);
    if (!needsProbe(known, now)) return;
    if (!probing.has(pack.code)) {
      probing.add(pack.code);
      const work = probeMachine(pack.code, fetchFn, options.limiter)
        .then((answer) => {
          if (persist)
            logProbe(network, pack.code, answer === undefined ? "unknown" : answer ? "rips" : "empty or off");
          if (answer === true) markRippable(pack.code, now);
          if (answer === false) markEmpty(pack.code, now);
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
  return { packs: chosen, complete };
}

export async function listPacks(options: Parameters<typeof evaluatePacks>[0] = {}): Promise<Pack[]> {
  return (await evaluatePacks(options)).packs;
}

type Options = Parameters<typeof evaluatePacks>[0];
let good: { packs: Pack[]; at: number } | undefined;
let running: Promise<Evaluation> | undefined;
const FRESH_MS = 60_000;

function evaluateOnce(options: Options, now: number): Promise<Evaluation> {
  running ??= evaluatePacks(options)
    .then((result) => {
      if (result.complete) good = { packs: result.packs, at: now };
      return result;
    })
    .finally(() => {
      running = undefined;
    });
  return running;
}

/**
 * The pack row the route answers with. Once a complete evaluation exists it answers from it at once and, when it is
 * a minute old, refreshes it in the background; an evaluation with an unanswered question is never kept as the good
 * list, so a flaky read cannot shrink the row. On a cold start there is nothing to answer from, so it waits for one
 * whole evaluation.
 */
export async function currentPacks(options: Options = {}): Promise<Pack[]> {
  return (await readPacks(options)).packs;
}

/** As `currentPacks`, but refuses a list with an unanswered question: a cache shared beyond this server keeps only whole lists. */
export async function completePacks(options: Options = {}): Promise<Pack[]> {
  const result = await readPacks(options);
  if (!result.complete) throw new Error("the pack list is incomplete");
  return result.packs;
}

async function readPacks(options: Options = {}): Promise<Evaluation> {
  const now = (options.now ?? Date.now)();
  if (good) {
    if (now - good.at >= FRESH_MS) void evaluateOnce(options, now).catch(() => undefined);
    return { packs: good.packs, complete: true };
  }
  return evaluateOnce(options, now);
}

export function forgetPackList(): void {
  good = undefined;
  running = undefined;
  probing.clear();
}

/** Tests: start from these answers (none by default) instead of the last known ones. */
export function forgetProbes(answers: Record<string, Probe> = {}): void {
  persist = false;
  cache = new Map(Object.entries(answers));
  probing.clear();
}

/** A probe found the machine can be ripped: a machine that was not on the list joins it at the next answer. */
function markRippable(code: string, now: number): void {
  const before = cache.get(code);
  remember(code, { rippable: true, at: now });
  if (good && !before?.rippable) good = { ...good, at: 0 };
}

/** Forgets what was learnt about a machine, for example after a rip found it empty. */
export function markEmpty(code: string, now = Date.now()): void {
  remember(code, { rippable: false, at: now });
  // The row drops it at once; the next answer is a fresh evaluation that may bring another machine in at that price.
  if (good) good = { packs: good.packs.filter((p) => p.code !== code), at: 0 };
}
