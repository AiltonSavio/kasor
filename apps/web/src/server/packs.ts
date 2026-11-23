// The pack list: Collector Crypt's machines, narrowed to the ones that can be ripped right now. A machine's stock does
// not say so (devnet's pokemon_250 lists 424 common cards and answers "Machine is empty"), so the server asks
// `generatePack` with a throwaway address and caches the answer (devnet only: a mainnet build sends no made-up pack
// requests and decides by stock; see `packPolicy`). Success is remembered for five minutes, a refusal for
// one, so a machine that fills or empties shows up soon and Collector Crypt's 50-requests-per-ten-minutes limit holds.
import { CC_API, NETWORK, PROBE_ADDRESS } from "../lib/config";
import {
  candidateGroups,
  choosePacks,
  type Network,
  PACK_PRICE_CEILING,
  type Pack,
  packPolicy,
  parseMachines,
} from "../lib/packs";
import { machineIsCore } from "./packCards";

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

export async function listPacks(
  options: {
    now?: () => number;
    fetchFn?: typeof fetch;
    ceiling?: number;
    network?: Network;
    /** Whether every card on the machine is a Metaplex Core asset; a machine that fails it is not offered. */
    isCoreMachine?: (code: string) => Promise<boolean>;
  } = {},
): Promise<Pack[]> {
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
  const isCore =
    options.isCoreMachine ?? ((code: string) => machineIsCore(code, { now: () => now, fetchFn }));
  const rippable = new Set<string>();
  for (const group of groups) {
    for (const pack of group) {
      // A pull we cannot hold is a pack where Borrow and trade never appears: such a machine is skipped before it is probed.
      if (!(await isCore(pack.code))) continue;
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
  }
  return choosePacks(groups, rippable);
}

/** Forgets what was learnt about a machine, for example after a rip found it empty. */
export function markEmpty(code: string, now = Date.now()): void {
  cache.set(code, { rippable: false, at: now });
}
