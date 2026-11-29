// What the pack probes last found, kept across restarts so a restarted server offers exactly the machines it knew could be ripped,
// instead of offering everything unprobed (Players saw switched-off machines appear and vanish, 2026-11-26). Two sources, the
// newest answer per machine winning: the checked-in table `pnpm pack-core` writes (src/server/pack-probes.json), and the file the
// running server keeps (.next/cache, where it can write; on a read-only host the checked-in table alone seeds it).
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

/** Every machine's newest answer from the tables, in order of trust: a later table only wins with a newer answer. */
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

export const savedFile = (network: Network) =>
  join(process.cwd(), ".next", "cache", `pack-probes-${network}.json`);

function readSaved(file: string): ProbeTable | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ProbeTable;
  } catch {
    return undefined;
  }
}

/** The probe answers a server starts with on this network. */
export function startingProbes(network: Network): Map<string, Probe> {
  const table = (checkedIn as Partial<Record<Network, ProbeTable>>)[network];
  return mergeProbes(table, readSaved(savedFile(network)));
}

let pendingWrite: ReturnType<typeof setTimeout> | undefined;

/** Keeps the answers for the next start, a few seconds after the last change; a host that cannot write keeps nothing. */
export function saveProbes(network: Network, probes: ReadonlyMap<string, Probe>): void {
  if (pendingWrite) clearTimeout(pendingWrite);
  pendingWrite = setTimeout(() => {
    pendingWrite = undefined;
    try {
      const file = savedFile(network);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(Object.fromEntries(probes)));
    } catch {
      // read-only host: the checked-in table seeds the next start
    }
  }, 3000);
  pendingWrite.unref?.();
}

/**
 * Every generatePack probe the server makes, one JSON line each (machine, outcome, time), in .next/cache/probe-log-<network>.jsonl
 * and the server's log, so the rate can be shown to stay within three an hour.
 */
export function logProbe(network: Network, code: string, outcome: string, at = new Date()): void {
  const line = JSON.stringify({ at: at.toISOString(), code, outcome });
  console.info(`[pack probe] ${line}`);
  try {
    const file = join(process.cwd(), ".next", "cache", `probe-log-${network}.jsonl`);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${line}\n`);
  } catch {
    // read-only host: the server log keeps it
  }
}
