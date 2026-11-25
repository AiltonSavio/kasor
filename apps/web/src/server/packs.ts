// The pack list: Collector Crypt's machines, narrowed to the ones that can be ripped right now. A machine's stock does
// not say so (devnet's pokemon_250 lists 424 common cards and answers "Machine is empty"), so the server asks
// `generatePack` with a throwaway address and caches the answer (devnet only: a mainnet build sends no made-up pack
// requests and decides by stock; see `packPolicy`). Success is remembered for five minutes, a refusal for
// one, so a machine that fills or empties shows up soon and Collector Crypt's 50-requests-per-ten-minutes limit holds.
import { CC_API, NETWORK, PROBE_ADDRESS } from "../lib/config";
import type { CoreVerdict } from "../lib/coreShare";
import {
  candidateGroups,
  choosePacks,
  type Network,
  PACK_PRICE_CEILING,
  type Pack,
  packPolicy,
  parseMachines,
} from "../lib/packs";
import { attestorCapabilities } from "./attestor";
import { machineVerdict } from "./packCards";

type Probe = { rippable: boolean; at: number };
const cache = new Map<string, Probe>();
const OK_MS = 5 * 60_000;
const REFUSED_MS = 60_000;

const fresh = (p: Probe | undefined, now: number) => p && now - p.at < (p.rippable ? OK_MS : REFUSED_MS);

/** True when generatePack answers with a transaction; false when the machine says it is empty, low or off; undefined when it could not be asked. */
export async function probeMachine(
  code: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean | undefined> {
  try {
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

export type Evaluation = { packs: Pack[]; complete: boolean };

/**
 * The offered packs, and whether every question that decides them was answered. A Core check that could not be read
 * leaves its machine out for now and makes the evaluation incomplete, so the caller never keeps it as the good list.
 */
export async function evaluatePacks(
  options: {
    now?: () => number;
    fetchFn?: typeof fetch;
    ceiling?: number;
    network?: Network;
    /** The machine's Core verdict (share of its pulls that are Core, and whether it is shown). Undefined is unknown. */
    coreVerdict?: (pack: Pack) => Promise<CoreVerdict | undefined>;
    /** Shorthand for tests: every card Core or not. */
    isCoreMachine?: (code: string) => Promise<boolean | undefined>;
  } = {},
): Promise<Evaluation> {
  const policy = packPolicy(options.network ?? NETWORK);
  const now = (options.now ?? Date.now)();
  const fetchFn = options.fetchFn ?? fetch;
  const res = await fetchFn(`${CC_API}/api/machines`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Collector Crypt's machine list answered ${res.status}`);
  const body = await res.json();
  const names = Object.fromEntries(
    ((body as { machines?: { code?: string; name?: string }[] }).machines ?? []).flatMap((m) =>
      m.code && m.name ? [[m.code, m.name] as const] : [],
    ),
  );
  const groups = candidateGroups(
    parseMachines(body),
    options.ceiling ?? PACK_PRICE_CEILING,
    names,
    policy.partnerMachines,
  );
  const verdictOf =
    options.coreVerdict ??
    (options.isCoreMachine
      ? async (pack: Pack): Promise<CoreVerdict | undefined> => {
          const core = await options.isCoreMachine?.(pack.code);
          return core === undefined ? undefined : { shown: core, share: core ? 1 : 0, method: "pulls" };
        }
      : async (pack: Pack) =>
          machineVerdict(
            { code: pack.code, odds: Object.fromEntries(pack.tiers.map((t) => [t.key, t.odds])) },
            { now: () => now, fetchFn, pnftEnabled: (await attestorCapabilities()).pnft },
          ));
  const shares = new Map<string, number>();
  let complete = true;
  const rippable = new Set<string>();
  // Each price is decided on its own, so the prices are checked side by side; within one price the candidates go in order.
  await Promise.all(
    groups.map(async (group) => {
      for (const pack of group) {
        // A pull we cannot hold is a pack where Borrow and trade never appears: such a machine is skipped before it is probed.
        const verdict = await verdictOf(pack);
        if (verdict === undefined || verdict.shown === undefined) {
          complete = false;
          continue;
        }
        if (!verdict.shown) continue;
        if (verdict.share !== undefined) shares.set(pack.code, verdict.share);
        if (!policy.probe) {
          // No probe request goes to the service: stock decides, and a machine reported empty is skipped for a while.
          const reported = cache.get(pack.code);
          if (reported && !reported.rippable && fresh(reported, now)) continue;
          rippable.add(pack.code);
          break;
        }
        let known = cache.get(pack.code);
        if (!fresh(known, now)) {
          const answer = await probeMachine(pack.code, fetchFn);
          if (answer !== undefined) {
            known = { rippable: answer, at: now };
            cache.set(pack.code, known);
          }
        }
        if (known?.rippable) {
          rippable.add(pack.code);
          break; // one pack per price: no need to probe the rest of this price
        }
      }
    }),
  );
  const chosen = choosePacks(groups, rippable).map((p) => {
    const coreShare = shares.get(p.code);
    return coreShare === undefined ? p : { ...p, coreShare };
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
  const now = (options.now ?? Date.now)();
  if (good) {
    if (now - good.at >= FRESH_MS) void evaluateOnce(options, now).catch(() => undefined);
    return good.packs;
  }
  return (await evaluateOnce(options, now)).packs;
}

export function forgetPackList(): void {
  good = undefined;
  running = undefined;
}

/** Forgets what was learnt about a machine, for example after a rip found it empty. */
export function markEmpty(code: string, now = Date.now()): void {
  cache.set(code, { rippable: false, at: now });
  // The row drops it at once; the next answer is a fresh evaluation that may bring another machine in at that price.
  if (good) good = { packs: good.packs.filter((p) => p.code !== code), at: 0 };
}
