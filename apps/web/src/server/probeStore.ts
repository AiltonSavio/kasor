import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Network } from "../lib/config";
import checkedIn from "./pack-probes.json";

export type Probe = { rippable: boolean; at: number };
export type ProbeTable = Record<string, Probe>;

const isProbe = (v: unknown): v is Probe =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Probe).rippable === "boolean" &&
  typeof (v as Probe).at === "number";

export function mergeProbes(...tables: (ProbeTable | undefined)[]): Map<string, Probe> {
  const out = new Map<string, Probe>();
  for (const table of tables) {
    for (const [code, p] of Object.entries(table ?? {})) {
      if (!isProbe(p)) continue;
      const known = out.get(code);
      if (!known || p.at > known.at) out.set(code, { rippable: p.rippable, at: p.at });
    }
  }
  return out;
}

/** Probe answers kept where every instance of the server finds them: the `PackProbes` object, on Cloudflare. */
export type SharedProbes = {
  read(): Promise<ProbeTable>;
  record(code: string, probe: Probe): Promise<void>;
};

export type ProbeStorage = {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
};

export async function readStoredProbes(storage: ProbeStorage): Promise<ProbeTable> {
  return (await storage.get<ProbeTable>("probes")) ?? {};
}

/** Keeps the newer answer per machine, so an answer that arrives late never replaces a fresher one. */
export async function recordStoredProbe(storage: ProbeStorage, code: string, probe: Probe): Promise<void> {
  const table = mergeProbes(await readStoredProbes(storage), { [code]: probe });
  await storage.put("probes", Object.fromEntries(table));
}

export const savedFile = (network: Network) =>
  join(process.cwd(), ".next", "cache", `pack-probes-${network}.json`);

function readSaved(file: string): ProbeTable | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ProbeTable;
  } catch {
    return undefined;
  }
}

export function startingProbes(network: Network): Map<string, Probe> {
  const table = (checkedIn as Partial<Record<Network, ProbeTable>>)[network];
  return mergeProbes(table, readSaved(savedFile(network)));
}

let pendingWrite: ReturnType<typeof setTimeout> | undefined;

export function saveProbes(network: Network, probes: ReadonlyMap<string, Probe>): void {
  if (pendingWrite) clearTimeout(pendingWrite);
  pendingWrite = setTimeout(() => {
    pendingWrite = undefined;
    try {
      const file = savedFile(network);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(Object.fromEntries(probes)));
    } catch {}
  }, 3000);
  pendingWrite.unref?.();
}

export function logProbe(network: Network, code: string, outcome: string, at = new Date()): void {
  const line = JSON.stringify({ at: at.toISOString(), code, outcome });
  console.info(`[pack probe] ${line}`);
  try {
    const file = join(process.cwd(), ".next", "cache", `probe-log-${network}.jsonl`);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${line}\n`);
  } catch {}
}
