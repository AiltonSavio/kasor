// The one owner of the purchase file in this process (ticket 61): opens it, proves the lock, starts the lanes, and hands
// the service to the routes. Kept on `globalThis` so a reload in development reuses the handle and the timers instead of
// opening the file twice. When anything a sale needs is missing, there is no service and every pack route answers
// PACKS_PAUSED: packs are never sold into a place nobody chose.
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
import { CC_API, fallbackRpc, NET, NETWORK, NETWORKS, type Network, WINDOW_SECS } from "@/lib/config";
import { currentPacks } from "@/server/packs";
import { applyCommandFiles } from "./adminFolder";
import { collectorCrypt, proofRpc, solanaChain } from "./clients";
import type { PackTemplate } from "./packTx";
import { createPurchaseService, type PurchaseService } from "./service";
import { openPurchaseStore, type PurchaseStore } from "./store";

const GENESIS: Record<Network, string> = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
};

/**
 * What a pack payment must pay, per network. The devnet treasury was captured on 2026-11-30 (61/facts-e1-e7.md). The
 * mainnet list is empty until ticket 16 captures and reviews one: until then a mainnet build sells no pack.
 */
export const PACK_TEMPLATES: Record<Network, PackTemplate> = {
  devnet: {
    feePayer: "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv",
    usdcMint: NET.usdcMint,
    treasuries: ["9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq"],
  },
  mainnet: {
    feePayer: "GachaNgyXTU3zFogQ8Z5jR2BLXs8215X2AtEH18VxJq3",
    usdcMint: NET.usdcMint,
    treasuries: [],
  },
};

const BACKUPS_KEPT = 24;
const BACKUP_EVERY_MS = 10 * 60_000;

type Running = {
  service?: PurchaseService;
  store?: PurchaseStore;
  paused?: string;
  /** The chain reader's own provider has confirmed it serves this network. */
  readerOk?: boolean;
  timers: ReturnType<typeof setInterval>[];
};
const KEY = Symbol.for("kasor.purchases");
const slot = globalThis as unknown as { [KEY]?: Running };

/** An alert for one lane: a log line, and a message to `ALERT_WEBHOOK_URL` when it is set. */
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

/** A checked copy of the whole file, rows still in the write-ahead log included; the oldest beyond 24 is removed. */
export function backupNow(store: PurchaseStore, dir: string, now = Date.now()): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dest = join(
    dir,
    `purchases-${store.network}-${new Date(now).toISOString().replace(/[:.]/g, "-")}.sqlite`,
  );
  store.backup(dest);
  const copy = new DatabaseSync(dest, { readOnly: true });
  try {
    const check = copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    if (check.integrity_check !== "ok")
      throw new Error(`the backup failed its check: ${check.integrity_check}`);
    // nothing is ever deleted, so a copy with fewer Purchases than the file is not a copy of it
    const copied = Number((copy.prepare("SELECT count(*) AS c FROM purchases").get() as { c: number }).c);
    if (copied < store.count())
      throw new Error(`the backup holds ${copied} purchases, the file ${store.count()}`);
  } finally {
    copy.close();
  }
  const kept = readdirSync(dir)
    .filter((f) => f.startsWith(`purchases-${store.network}-`) && f.endsWith(".sqlite"))
    .sort();
  // an older copy is removed only if it holds no more Purchases than the newest: after a restore of an old file the
  // fuller copies are the ones worth keeping
  const newest = store.count();
  for (const old of kept.slice(0, Math.max(0, kept.length - BACKUPS_KEPT))) {
    // a copy that cannot be counted is kept: it may be the fuller one
    let held = Number.POSITIVE_INFINITY;
    try {
      const db = new DatabaseSync(join(dir, old), { readOnly: true });
      held = Number((db.prepare("SELECT count(*) AS c FROM purchases").get() as { c: number }).c);
      db.close();
    } catch (error) {
      alertLine("backup-unreadable", { file: old, error: String(error) });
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

/** Why packs cannot be sold from this environment, or undefined when everything a sale needs is set. */
export function missingSetting(env: NodeJS.ProcessEnv, network: Network): string | undefined {
  if (!env.PURCHASE_DB_FILE) return "PURCHASE_DB_FILE is not set";
  // a second provider that is the first under another spelling corroborates nothing, on any network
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
    if (PACK_TEMPLATES.mainnet.treasuries.length === 0) return "no mainnet treasury has been captured";
  }
  return undefined;
}

/** A lane that has not finished one pass after this long is reported once. */
const LANE_LATE_MS = 30_000;

/** Runs `work` every `ms`, never two passes at once; a pass still running after 30 s raises one alert. */
export function every(
  running: { timers: ReturnType<typeof setInterval>[] },
  lane: string,
  ms: number,
  work: () => Promise<void>,
  alert: (event: string, detail?: Record<string, unknown>) => void = alertLine,
) {
  let busySince = 0;
  let reported = false;
  running.timers.push(
    setInterval(() => {
      if (busySince) {
        if (!reported && Date.now() - busySince > LANE_LATE_MS) {
          reported = true;
          alert("lane-late", { lane, seconds: Math.round((Date.now() - busySince) / 1000) });
        }
        return;
      }
      busySince = Date.now();
      void work()
        .catch((error) =>
          console.error(JSON.stringify({ level: "error", msg: "purchase-lane", lane, error: String(error) })),
        )
        .finally(() => {
          busySince = 0;
          reported = false;
        });
    }, ms),
  );
}

/** Called once when the Node server starts (`instrumentation.ts`). Safe to call again: a running owner is kept. */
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
  try {
    const store = openPurchaseStore({ file: env.PURCHASE_DB_FILE as string, network: NETWORK });
    running.store = store;
    const backupDir = env.PURCHASE_BACKUP_DIR;
    if (backupDir) backupNow(store, backupDir);

    const rpcUrl = env.PURCHASE_RPC_URL ?? env.RPC_UPSTREAM_URL ?? fallbackRpc();
    const proofs = [proofRpc("first", rpcUrl)];
    if (env.PURCHASE_RPC_URL_2) proofs.push(proofRpc("second", env.PURCHASE_RPC_URL_2));
    const chain = solanaChain(rpcUrl, proofs);
    // Every provider must serve this network's cluster. No answer is not a yes: until each has answered, nothing is sold
    // and no verdict is written; a wrong answer raises an alert.
    let missedChecks = 0;
    const checkCluster = async () => {
      const answers = await Promise.all(proofs.map((rpc) => rpc.genesisHash?.().catch(() => undefined)));
      // The first provider is the one the chain reader uses. While it is on the right cluster, payments already made
      // are still read and their packs opened, whatever a second provider says or fails to say.
      // Three checks in a row with no reply and the reader stops too: it is no longer known what it is reading.
      if (answers[0] !== undefined) {
        running.readerOk = answers[0] === GENESIS[NETWORK];
        missedChecks = 0;
      } else if (++missedChecks >= 3) {
        running.readerOk = false;
      }
      if (answers.some((g) => g !== undefined && g !== GENESIS[NETWORK])) {
        running.paused = "an RPC is not on this network's cluster";
        alertLine("genesis-mismatch", { network: NETWORK });
      } else if (answers.some((g) => g === undefined)) {
        running.paused = running.paused ?? "the RPC has not confirmed its cluster yet";
      } else {
        running.paused = undefined;
      }
    };
    await checkCluster();

    const service = createPurchaseService({
      store,
      template: PACK_TEMPLATES[NETWORK],
      now: Date.now,
      priceOf: async (packType) => {
        const pack = (await currentPacks()).find((p) => p.code === packType);
        return pack ? Math.round(pack.price * 1_000_000) : undefined;
      },
      alert: alertLine,
      journal: journalTo(backupDir),
      windowMs: WINDOW_SECS * 1000,
      genesisHash: GENESIS[NETWORK],
      forwardOff: env.PURCHASE_FORWARD === "off",
      openerOff: env.PURCHASE_OPENER === "off",
      proverOff: env.PURCHASE_PROVER === "off",
      cc: collectorCrypt(CC_API),
      chain,
    });
    running.service = service;

    every(running, "chain", 1000, async () => {
      if (running.readerOk) await service.tickChain();
    });
    // these two keep their own count of calls in flight, so a pass does not wait for the one before it
    for (const [lane, tick] of [
      ["forward", () => service.tickForward()],
      ["open", () => service.tickOpen()],
    ] as const) {
      running.timers.push(
        setInterval(() => {
          void tick().catch((error) =>
            console.error(
              JSON.stringify({ level: "error", msg: "purchase-lane", lane, error: String(error) }),
            ),
          );
        }, 500),
      );
    }
    every(running, "proof", 2000, async () => {
      if (!running.paused) await service.tickProof();
    });
    every(running, "housekeeping", 30_000, () => service.tickHousekeeping());
    every(running, "cluster", 60_000, checkCluster);
    const adminDir = env.PURCHASE_ADMIN_DIR;
    if (adminDir)
      every(running, "commands", 5000, () =>
        applyCommandFiles(adminDir, (command) => service.command(command)),
      );
    if (backupDir) {
      every(running, "backup", BACKUP_EVERY_MS, async () => {
        try {
          backupNow(store, backupDir);
        } catch (error) {
          alertLine("backup-failed", { error: String(error) });
        }
      });
    }
    console.log(JSON.stringify({ level: "info", msg: "purchases-started", network: NETWORK }));
  } catch (error) {
    running.paused = error instanceof Error ? error.message : "the purchase file could not be opened";
    console.error(JSON.stringify({ level: "error", msg: "packs-paused", reason: running.paused }));
  }
}

/** The service, or the reason packs are paused. Routes answer 503 PACKS_PAUSED for the latter. */
export function purchases(
  use: "sell" | "read" = "sell",
): { service: PurchaseService } | { paused: string; configured: boolean } {
  const running = slot[KEY];
  // with a purchase file named, a pause may be hiding Purchases that are waiting: a reader must not take it for "none"
  const configured = Boolean(process.env.PURCHASE_DB_FILE);
  if (!running) return { paused: "the purchase service has not started", configured };
  // what is already recorded can always be read and settled; only starting new purchases needs every check to pass
  if (!running.service || (running.paused && use === "sell"))
    return { paused: running.paused ?? "the purchase service is not running", configured };
  return { service: running.service };
}

/** The open purchase file, for a reader in this process (the referral lane, ticket 43): the file is locked to it. */
export function purchaseStore(): PurchaseStore | undefined {
  return slot[KEY]?.store;
}

/** For tests: stops the timers and closes the file. */
export function stopPurchases(): void {
  const running = slot[KEY];
  if (!running) return;
  for (const t of running.timers) clearInterval(t);
  running.store?.close();
  slot[KEY] = undefined;
}
