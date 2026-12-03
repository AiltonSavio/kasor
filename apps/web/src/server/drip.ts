import { readFileSync, renameSync, writeFileSync } from "node:fs";

export type DripConfig = {
  lamports: bigint;
  usdc: bigint;
  perIpPerHour: number;
  perDay: number;
  minFunderLamports: bigint;
};

export const DEFAULT_DRIP: DripConfig = {
  lamports: 20_000_000n,
  usdc: 300n,
  perIpPerHour: 5,
  perDay: 100,
  minFunderLamports: 500_000_000n,
};

export type DripAsk = { wallet: string; ip: string; at: number; perIpPerHour: number; perDay: number };
export type DripVerdict = "reserved" | "already-dripped" | "ip-limit" | "daily-limit";

/** The drip's record of who was funded. One writer decides: this process, or the Durable Object on Cloudflare. */
export interface DripStore {
  reserve(ask: DripAsk): Promise<DripVerdict>;
  release(ask: DripAsk): Promise<void>;
}

export interface DripRecords {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
}

export interface DripChain {
  funderLamports(): Promise<bigint>;
  send(wallet: string, config: DripConfig): Promise<string>;
}

export type DripResult =
  | { status: "dripped"; signature: string; lamports: string; usdc: string }
  | {
      status: "invalid-address" | "already-dripped" | "ip-limit" | "daily-limit" | "funder-low" | "failed";
      message: string;
    };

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

const walletKey = (wallet: string) => `wallet:${wallet}`;
const ipKey = (ip: string) => `ip:${ip}`;
const dayRecord = (day: string) => `day:${day}`;

/** Takes the wallet, one of the address's hourly requests and one of the day's, or says which rule refuses. */
export async function reserveDrip(records: DripRecords, ask: DripAsk): Promise<DripVerdict> {
  if (await records.get(walletKey(ask.wallet))) return "already-dripped";
  const hits = ((await records.get<number[]>(ipKey(ask.ip))) ?? []).filter((t) => t > ask.at - HOUR);
  if (hits.length >= ask.perIpPerHour) return "ip-limit";
  const day = dayRecord(dayKey(ask.at));
  const count = (await records.get<number>(day)) ?? 0;
  if (count >= ask.perDay) return "daily-limit";
  await records.put(walletKey(ask.wallet), true);
  await records.put(ipKey(ask.ip), [...hits, ask.at]);
  await records.put(day, count + 1);
  return "reserved";
}

export async function releaseDrip(records: DripRecords, ask: DripAsk): Promise<void> {
  await records.delete(walletKey(ask.wallet));
  const hits = (await records.get<number[]>(ipKey(ask.ip))) ?? [];
  const i = hits.indexOf(ask.at);
  if (i >= 0) {
    const left = hits.toSpliced(i, 1);
    if (left.length > 0) await records.put(ipKey(ask.ip), left);
    else await records.delete(ipKey(ask.ip));
  }
  const day = dayRecord(dayKey(ask.at));
  const count = (await records.get<number>(day)) ?? 0;
  if (count > 1) await records.put(day, count - 1);
  else await records.delete(day);
}

type Saved = { wallets: string[]; ips: { ip: string; at: number }[]; days: Record<string, number> };

function fromSaved(saved: Saved | undefined): Map<string, unknown> {
  const kept = new Map<string, unknown>();
  for (const wallet of saved?.wallets ?? []) kept.set(walletKey(wallet), true);
  for (const { ip, at } of saved?.ips ?? [])
    kept.set(ipKey(ip), [...((kept.get(ipKey(ip)) as number[] | undefined) ?? []), at]);
  for (const [day, count] of Object.entries(saved?.days ?? {})) kept.set(dayRecord(day), count);
  return kept;
}

function toSaved(kept: Map<string, unknown>): Saved {
  const saved: Saved = { wallets: [], ips: [], days: {} };
  for (const [key, value] of kept) {
    const name = key.slice(key.indexOf(":") + 1);
    if (key.startsWith("wallet:")) saved.wallets.push(name);
    else if (key.startsWith("ip:")) for (const at of value as number[]) saved.ips.push({ ip: name, at });
    else saved.days[name] = value as number;
  }
  return saved;
}

function localStore(initial: Saved | undefined, saved: (kept: Map<string, unknown>) => void): DripStore {
  const kept = fromSaved(initial);
  const records: DripRecords = {
    get: async <T>(key: string) => kept.get(key) as T | undefined,
    put: async (key, value) => void kept.set(key, value),
    delete: async (key) => void kept.delete(key),
  };
  // One at a time, as a Durable Object runs them: two requests for one wallet must not both find it unfunded.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work);
    last = mine.catch(() => undefined);
    return mine;
  };
  return {
    reserve: (ask) =>
      inTurn(async () => {
        const verdict = await reserveDrip(records, ask);
        if (verdict === "reserved") saved(kept);
        return verdict;
      }),
    release: (ask) =>
      inTurn(async () => {
        await releaseDrip(records, ask);
        saved(kept);
      }),
  };
}

export function createMemoryStore(): DripStore {
  return localStore(undefined, () => undefined);
}

export function createFileStore(path: string): DripStore {
  let initial: Saved | undefined;
  try {
    initial = JSON.parse(readFileSync(path, "utf8")) as Saved;
  } catch {}
  return localStore(initial, (kept) => {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(toSaved(kept)), { mode: 0o600 });
    renameSync(tmp, path);
  });
}

export function createDrip(deps: {
  config: DripConfig;
  store: DripStore;
  chain: DripChain;
  now?: () => number;
}) {
  const { config, store, chain } = deps;
  const now = deps.now ?? Date.now;

  // A release that fails leaves the wallet marked as funded; say so, and still give the visitor the real answer.
  const giveBack = (ask: DripAsk) =>
    store.release(ask).catch((error) =>
      console.error(
        JSON.stringify({
          level: "error",
          msg: "drip-release-failed",
          wallet: ask.wallet,
          error: String(error),
        }),
      ),
    );

  const run = async (wallet: string, ip: string): Promise<DripResult> => {
    if (!BASE58.test(wallet)) return { status: "invalid-address", message: "That is not a wallet address." };
    const ask: DripAsk = { wallet, ip, at: now(), perIpPerHour: config.perIpPerHour, perDay: config.perDay };
    const verdict = await store.reserve(ask);
    if (verdict === "already-dripped") {
      return { status: "already-dripped", message: "This wallet already received its starter funds." };
    }
    if (verdict === "ip-limit") {
      return {
        status: "ip-limit",
        message: "Too many starter requests from this network. Try again in an hour.",
      };
    }
    if (verdict === "daily-limit") {
      return {
        status: "daily-limit",
        message: "The sandbox has given out all of today's starter funds. Try again tomorrow.",
      };
    }
    let lamports: bigint;
    try {
      lamports = await chain.funderLamports();
    } catch {
      await giveBack(ask);
      return { status: "failed", message: "Could not reach the network. Try again in a moment." };
    }
    if (lamports < config.minFunderLamports + config.lamports) {
      await giveBack(ask);
      return { status: "funder-low", message: "The sandbox is out of starter funds right now." };
    }
    try {
      const signature = await chain.send(wallet, config);
      return {
        status: "dripped",
        signature,
        lamports: config.lamports.toString(),
        usdc: config.usdc.toString(),
      };
    } catch {
      await giveBack(ask);
      return { status: "failed", message: "The starter funds could not be sent. Try again in a moment." };
    }
  };

  return run;
}
