// The starter drip's rules, with no I/O of their own so each limit can be tested: once per wallet, a cap per IP
// address per hour, a total daily cap, and a refusal when the funding wallet runs low. The funder's key is read in
// `drip-chain.ts` only and is never logged.
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export type DripConfig = {
  /** SOL sent to each wallet, in lamports. */
  lamports: bigint;
  /** Devnet USDC minted to each wallet, in whole USDC. */
  usdc: bigint;
  perIpPerHour: number;
  perDay: number;
  /** The funder keeps at least this much SOL; below it, drips stop. */
  minFunderLamports: bigint;
};

/** 300 USDC buys the dearest pack ($250) with room for a Loan's fee. 0.02 SOL covers the Loan and Claim account rents and the Player's USDC account, with a wide margin for fees. */
export const DEFAULT_DRIP: DripConfig = {
  lamports: 20_000_000n,
  usdc: 300n,
  perIpPerHour: 5,
  perDay: 100,
  minFunderLamports: 500_000_000n,
};

export interface DripStore {
  hasWallet(wallet: string): boolean;
  addWallet(wallet: string): void;
  removeWallet(wallet: string): void;
  ipHits(ip: string, sinceMs: number): number;
  addIpHit(ip: string, atMs: number): void;
  removeIpHit(ip: string, atMs: number): void;
  dayCount(day: string): number;
  addDay(day: string): void;
  removeDay(day: string): void;
}

export interface DripChain {
  funderLamports(): Promise<bigint>;
  /** Sends the SOL and the USDC to `wallet` in one transaction; returns its signature. */
  send(wallet: string, config: DripConfig): Promise<string>;
}

export type DripResult =
  | { status: "dripped"; signature: string; lamports: string; usdc: string }
  | {
      status: "invalid-address" | "already-dripped" | "ip-limit" | "daily-limit" | "funder-low" | "failed";
      message: string;
    };

/** HTTP status for each result. */
export const DRIP_HTTP: Record<DripResult["status"], number> = {
  dripped: 200,
  "invalid-address": 400,
  "already-dripped": 409,
  "ip-limit": 429,
  "daily-limit": 429,
  "funder-low": 503,
  failed: 502,
};

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HOUR = 3_600_000;
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Saved = { wallets: string[]; ips: { ip: string; at: number }[]; days: Record<string, number> };

export function createMemoryStore(initial?: Saved): DripStore & { snapshot(): Saved } {
  const wallets = new Set<string>(initial?.wallets ?? []);
  const ips: { ip: string; at: number }[] = [...(initial?.ips ?? [])];
  const days = new Map<string, number>(Object.entries(initial?.days ?? {}));
  return {
    hasWallet: (w) => wallets.has(w),
    addWallet: (w) => void wallets.add(w),
    removeWallet: (w) => void wallets.delete(w),
    ipHits: (ip, since) => ips.filter((h) => h.ip === ip && h.at > since).length,
    addIpHit: (ip, at) => void ips.push({ ip, at }),
    removeIpHit: (ip, at) => {
      const i = ips.findIndex((h) => h.ip === ip && h.at === at);
      if (i >= 0) ips.splice(i, 1);
    },
    dayCount: (d) => days.get(d) ?? 0,
    addDay: (d) => void days.set(d, (days.get(d) ?? 0) + 1),
    removeDay: (d) => void days.set(d, Math.max((days.get(d) ?? 0) - 1, 0)),
    snapshot: () => ({ wallets: [...wallets], ips: [...ips], days: Object.fromEntries(days) }),
  };
}

/** A store that survives a restart: one JSON file, written through a temporary file. */
export function createFileStore(path: string): DripStore {
  let initial: Saved | undefined;
  try {
    initial = JSON.parse(readFileSync(path, "utf8")) as Saved;
  } catch {
    // no file yet
  }
  const memory = createMemoryStore(initial);
  const save = () => {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(memory.snapshot()), { mode: 0o600 });
    renameSync(tmp, path);
  };
  const saving =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A) => {
      fn(...args);
      save();
    };
  return {
    hasWallet: memory.hasWallet,
    ipHits: memory.ipHits,
    dayCount: memory.dayCount,
    addWallet: saving(memory.addWallet),
    removeWallet: saving(memory.removeWallet),
    addIpHit: saving(memory.addIpHit),
    removeIpHit: saving(memory.removeIpHit),
    addDay: saving(memory.addDay),
    removeDay: saving(memory.removeDay),
  };
}

export function createDrip(deps: {
  config: DripConfig;
  store: DripStore;
  chain: DripChain;
  now?: () => number;
}) {
  const { config, store, chain } = deps;
  const now = deps.now ?? Date.now;
  let queue: Promise<unknown> = Promise.resolve();

  const run = async (wallet: string, ip: string): Promise<DripResult> => {
    if (!BASE58.test(wallet)) return { status: "invalid-address", message: "That is not a wallet address." };
    if (store.hasWallet(wallet)) {
      return { status: "already-dripped", message: "This wallet already received its starter funds." };
    }
    const at = now();
    if (store.ipHits(ip, at - HOUR) >= config.perIpPerHour) {
      return {
        status: "ip-limit",
        message: "Too many starter requests from this network. Try again in an hour.",
      };
    }
    const day = dayKey(at);
    if (store.dayCount(day) >= config.perDay) {
      return {
        status: "daily-limit",
        message: "The sandbox has given out all of today's starter funds. Try again tomorrow.",
      };
    }
    let lamports: bigint;
    try {
      lamports = await chain.funderLamports();
    } catch {
      return { status: "failed", message: "Could not reach the network. Try again in a moment." };
    }
    if (lamports < config.minFunderLamports + config.lamports) {
      return { status: "funder-low", message: "The sandbox is out of starter funds right now." };
    }
    // Reserve before sending so two requests at once cannot both pass; release if the send fails.
    store.addWallet(wallet);
    store.addIpHit(ip, at);
    store.addDay(day);
    try {
      const signature = await chain.send(wallet, config);
      return {
        status: "dripped",
        signature,
        lamports: config.lamports.toString(),
        usdc: config.usdc.toString(),
      };
    } catch {
      store.removeWallet(wallet);
      store.removeIpHit(ip, at);
      store.removeDay(day);
      return { status: "failed", message: "The starter funds could not be sent. Try again in a moment." };
    }
  };

  // One request at a time: the limits are read and reserved without interleaving.
  return (wallet: string, ip: string): Promise<DripResult> => {
    const next = queue.then(() => run(wallet, ip));
    queue = next.catch(() => undefined);
    return next;
  };
}
