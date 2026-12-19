import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fallbackRpc, NETWORK, NETWORKS, type Network, WINDOW_SECS } from "@/lib/config";
import { cycle } from "@/server/originWork";
import { openPacks } from "@/server/packs";
import { keySource } from "@/server/serverKey";
import { partnerKeyRequired } from "@/server/vaultApi";
import { applyCommandFiles } from "./adminFolder";
import { collectorCrypt, proofRpc, solanaChain } from "./clients";
import type { PackTemplate } from "./packTx";
import { refundMode } from "./refund";
import { createPurchaseService, type PurchaseService } from "./service";
import { openPurchaseStore, type PurchaseStore } from "./store";

const GENESIS: Record<Network, string> = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
};

/**
 * Mainnet's fee payer and the account a pack pays are read from three finalized pack payments by other wallets (2026-12-16):
 * `8vUE8aLbdQwHC5tQp9Xye7tTYUBLrLtGQtQERkoKZKkt2FB2rrBpYQe51atcQGBTrzS5tQ43APVSkvuADjJVfsr`,
 * `2zdhNHP4GZv4i6KZgNQPRgjk9cW3cnPapc7z3MWZTrGmFCL9AkXZ927bWAyAUEutonmWcTtPTWsJNZS3CKx9jT5D`,
 * `4E3vjA2rFzkVXCjGPusPrgUfmeMuMprh6fqPBzrQduVxQYepBto1DnyR7EJfTvNqX24T21sNnCrZjD6hhfB9KYjU`
 * (test/fixtures/mainnet-pack-cycles.json). Each pays `D9CE…uzQZk`, Collector Crypt's USDC account, owned by the gacha wallet.
 */
export const PACK_TEMPLATES: Record<Network, PackTemplate> = {
  devnet: {
    feePayer: "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv",
    usdcMint: NETWORKS.devnet.usdcMint,
    treasuries: ["9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq"],
  },
  mainnet: {
    feePayer: "GachaNgyXTU3zFogQ8Z5jR2BLXs8215X2AtEH18VxJq3",
    usdcMint: NETWORKS.mainnet.usdcMint,
    treasuries: ["D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk"],
  },
};

const BACKUPS_KEPT = 24;
export const BACKUP_EVERY_MS = 10 * 60_000;

type Running = {
  service?: PurchaseService;
  store?: PurchaseStore;
  paused?: string;
  newPacksOff?: string;
  readerOk?: boolean;
  timers: ReturnType<typeof setInterval>[];
};
const KEY = Symbol.for("kasor.purchases");
const slot = globalThis as unknown as { [KEY]?: Running };

export function alertTo(lane: string) {
  const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));
  return (event: string, detail: Record<string, unknown> = {}) => {
    console.error(json({ level: "error", msg: `${lane}-alert`, event, ...detail }));
    const url = process.env.ALERT_WEBHOOK_URL;
    if (!url?.startsWith("https://")) return;
    void fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: json({ text: `Kasor ${lane} alert: ${event} ${json(detail)}` }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  };
}

const alertLine = alertTo("purchase");

export function backupNow(
  store: Pick<PurchaseStore, "backup" | "count" | "network">,
  dir: string,
  now = Date.now(),
  table: "purchases" | "pulls" = "purchases",
): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dest = join(
    dir,
    `${table}-${store.network}-${new Date(now).toISOString().replace(/[:.]/g, "-")}.sqlite`,
  );
  store.backup(dest);
  const copy = new DatabaseSync(dest, { readOnly: true });
  try {
    const check = copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    if (check.integrity_check !== "ok")
      throw new Error(`the backup failed its check: ${check.integrity_check}`);
    const copied = Number((copy.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
    if (copied < store.count())
      throw new Error(`the backup holds ${copied} ${table}, the file ${store.count()}`);
  } finally {
    copy.close();
  }
  const kept = readdirSync(dir)
    .filter((f) => f.startsWith(`${table}-${store.network}-`) && f.endsWith(".sqlite"))
    .sort();
  const newest = store.count();
  for (const old of kept.slice(0, Math.max(0, kept.length - BACKUPS_KEPT))) {
    let held = Number.POSITIVE_INFINITY;
    try {
      const db = new DatabaseSync(join(dir, old), { readOnly: true });
      held = Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
      db.close();
    } catch (error) {
      alertTo(table === "pulls" ? "social" : "purchase")("backup-unreadable", {
        file: old,
        error: String(error),
      });
    }
    if (held <= newest) rmSync(join(dir, old), { force: true });
  }
  return dest;
}

function journalTo(dir: string | undefined) {
  return (line: string) => {
    if (!dir) return;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fd = openSync(join(dir, "accepted.jsonl"), "a", 0o600);
    try {
      appendFileSync(fd, `${line}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  };
}

function sameHost(a: string, b: string): boolean {
  try {
    const name = (url: string) => new URL(url).hostname.replace(/\.$/, "").toLowerCase();
    return name(a) === name(b);
  } catch {
    return true;
  }
}

/**
 * Why no new Pack may be made, while the Packs already paid still settle: a Pack the vault creates without our partner
 * key carries no Pack Fee.
 */
export function newPacksOff(env: Record<string, string | undefined>, network: Network): string | undefined {
  return partnerKeyRequired(network) && !keySource(env, "CC_PARTNER_KEY")
    ? "CC_PARTNER_KEY is not set"
    : undefined;
}

export function missingSetting(env: NodeJS.ProcessEnv, network: Network): string | undefined {
  if (!env.PURCHASE_DB_FILE) return "PURCHASE_DB_FILE is not set";
  const first = env.PURCHASE_RPC_URL ?? env.RPC_UPSTREAM_URL ?? NETWORKS[network].rpc;
  if (first && env.PURCHASE_RPC_URL_2 && sameHost(first, env.PURCHASE_RPC_URL_2)) {
    return "PURCHASE_RPC_URL_2 is the same provider as the first RPC";
  }
  if (network === "mainnet") {
    if (!env.PURCHASE_RPC_URL) return "PURCHASE_RPC_URL is not set";
    if (!env.PURCHASE_RPC_URL_2) return "PURCHASE_RPC_URL_2 is not set";
    if (!env.PURCHASE_BACKUP_DIR) return "PURCHASE_BACKUP_DIR is not set";
    if (env.PURCHASE_OPENER === "off" || env.PURCHASE_FORWARD === "off" || env.PURCHASE_PROVER === "off") {
      return "a test switch is set on mainnet";
    }
    if (!existsSync(env.PURCHASE_DB_FILE) && env.PURCHASE_DB_INIT !== "1") {
      return "the purchase file does not exist and PURCHASE_DB_INIT is not 1";
    }
  }
  return undefined;
}

const LANE_LATE_MS = 30_000;

export function every(
  running: { timers: ReturnType<typeof setInterval>[] },
  lane: string,
  ms: number,
  work: () => Promise<void>,
  alert?: (event: string, detail?: Record<string, unknown>) => void,
) {
  let busySince = 0;
  let reported = false;
  running.timers.push(
    setInterval(() => {
      if (busySince) {
        if (!reported && Date.now() - busySince > LANE_LATE_MS) {
          reported = true;
          (alert ?? alertLine)("lane-late", { lane, seconds: Math.round((Date.now() - busySince) / 1000) });
        }
        return;
      }
      busySince = Date.now();
      cycle(() =>
        work()
          .catch((error) => {
            if (alert) alert("lane-failed", { lane, error: String(error) });
            else
              console.error(
                JSON.stringify({ level: "error", msg: "purchase-lane", lane, error: String(error) }),
              );
          })
          .finally(() => {
            busySince = 0;
            reported = false;
          }),
      );
    }, ms),
  );
}

export async function startPurchases(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (slot[KEY]) return;
  const running: Running = { timers: [] };
  slot[KEY] = running;
  const missing = missingSetting(env, NETWORK);
  if (missing) {
    running.paused = missing;
    console.warn(JSON.stringify({ level: "warn", msg: "packs-paused", reason: missing }));
    return;
  }
  running.newPacksOff = newPacksOff(env, NETWORK);
  if (running.newPacksOff)
    console.warn(JSON.stringify({ level: "warn", msg: "new-packs-off", reason: running.newPacksOff }));
  try {
    const store = openPurchaseStore({ file: env.PURCHASE_DB_FILE as string, network: NETWORK });
    running.store = store;
    const backupDir = env.PURCHASE_BACKUP_DIR;
    const held = env.KASOR_MODE === "held";
    if (backupDir) backupNow(store, backupDir);

    const rpcUrl = env.PURCHASE_RPC_URL ?? env.RPC_UPSTREAM_URL ?? fallbackRpc();
    const proofs = [proofRpc("first", rpcUrl)];
    if (env.PURCHASE_RPC_URL_2) proofs.push(proofRpc("second", env.PURCHASE_RPC_URL_2));
    const chain = solanaChain(rpcUrl, proofs);
    const providers = proofs.map(() => ({ confirmed: false, misses: 0 }));
    let proofsReady = false;
    const checkCluster = async () => {
      const answers = await Promise.all(proofs.map((rpc) => rpc.genesisHash?.().catch(() => undefined)));
      proofsReady = answers.every((hash) => hash === GENESIS[NETWORK]);
      let mismatch = false;
      for (const [index, hash] of answers.entries()) {
        const provider = providers[index];
        const role = index === 0 ? "payment" : "proof";
        if (hash === undefined) {
          provider.misses++;
          if (provider.misses === 3) alertLine(`${role}-rpc-silent`, { network: NETWORK });
          continue;
        }
        if (provider.misses >= 3) {
          console.log(JSON.stringify({ level: "info", msg: `${role}-rpc-returned`, network: NETWORK }));
        }
        provider.misses = 0;
        provider.confirmed = hash === GENESIS[NETWORK];
        if (!provider.confirmed) mismatch = true;
      }
      const [reader] = providers;
      running.readerOk = reader.confirmed && reader.misses < 3;
      if (mismatch) {
        running.paused = "an RPC is not on this network's cluster";
        alertLine("genesis-mismatch", { network: NETWORK });
      } else if (providers.some((provider) => !provider.confirmed)) {
        running.paused = "the RPC has not confirmed its cluster yet";
      } else {
        running.paused = running.readerOk ? undefined : "the payment RPC is not answering";
      }
    };
    await checkCluster();

    const service = createPurchaseService({
      store,
      template: PACK_TEMPLATES[NETWORK],
      now: Date.now,
      priceOf: async (packType) => {
        const pack = (await openPacks()).find((p) => p.code === packType);
        return pack ? Math.round(pack.price * 1_000_000) : undefined;
      },
      alert: alertLine,
      journal: journalTo(backupDir),
      windowMs: WINDOW_SECS * 1000,
      genesisHash: GENESIS[NETWORK],
      forwardOff: env.PURCHASE_FORWARD === "off",
      openerOff: env.PURCHASE_OPENER === "off",
      proverOff: env.PURCHASE_PROVER === "off",
      refunds: refundMode(env.PURCHASE_REFUNDS),
      cc: collectorCrypt(),
      chain,
    });
    running.service = service;

    // Never forward, open or reconcile a copied Purchase or one we might restore.
    if (!held) {
      every(running, "chain", 1000, async () => {
        if (running.readerOk) await service.tickChain();
      });
      for (const [lane, tick] of [
        ["forward", () => service.tickForward()],
        ["open", () => service.tickOpen()],
      ] as const) {
        running.timers.push(
          setInterval(() => {
            cycle(() =>
              tick().catch((error) =>
                console.error(
                  JSON.stringify({ level: "error", msg: "purchase-lane", lane, error: String(error) }),
                ),
              ),
            );
          }, 500),
        );
      }
      every(running, "proof", 2000, async () => {
        if (!running.paused && proofsReady) await service.tickProof();
      });
      every(running, "origin", 2000, async () => {
        if (!running.paused && proofsReady) await service.tickOrigin();
      });
      every(running, "housekeeping", 30_000, () => service.tickHousekeeping());
      every(running, "refunds", 5 * 60_000, async () => {
        if (!running.paused && proofsReady) await service.tickRefunds();
      });
      every(running, "cluster", 60_000, checkCluster);
      const adminDir = env.PURCHASE_ADMIN_DIR;
      if (adminDir)
        every(running, "commands", 5000, () =>
          applyCommandFiles(adminDir, (command) => service.command(command)),
        );
      if (backupDir) {
        const checkedBackup = async () => {
          try {
            backupNow(store, backupDir);
          } catch (error) {
            alertLine("backup-failed", { error: String(error) });
          }
        };
        every(running, "backup", BACKUP_EVERY_MS, checkedBackup);
      }
    }
    console.log(JSON.stringify({ level: "info", msg: "purchases-started", network: NETWORK }));
  } catch (error) {
    running.paused = error instanceof Error ? error.message : "the purchase file could not be opened";
    console.error(JSON.stringify({ level: "error", msg: "packs-paused", reason: running.paused }));
  }
}

export function purchases(
  use: "reserve" | "sell" | "read" = "sell",
): { service: PurchaseService } | { paused: string; configured: boolean } {
  const running = slot[KEY];
  const configured = Boolean(process.env.PURCHASE_DB_FILE);
  if (!running) return { paused: "the purchase service has not started", configured };
  if (!running.service || (running.paused && use !== "read"))
    return { paused: running.paused ?? "the purchase service is not running", configured };
  if (running.newPacksOff && use === "reserve") return { paused: running.newPacksOff, configured };
  return { service: running.service };
}

export function purchaseStore(): PurchaseStore | undefined {
  return slot[KEY]?.store;
}

export function stopPurchases(): void {
  const running = slot[KEY];
  if (!running) return;
  for (const t of running.timers) clearInterval(t);
  running.store?.close();
  slot[KEY] = undefined;
}
