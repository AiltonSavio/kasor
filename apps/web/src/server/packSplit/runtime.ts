// The real dependencies of Pack Splits (ticket 77): the open route's, and the runner lane started with the server. Devnet
// only for now: the mainnet program has no Pack Split, and the runner must not ask Collector Crypt's live service for packs.
// Both need all three settings, so no split is signed while no runner can buy or refund it:
//   PACK_SPLIT_SERVER_KEY_FILE  the server key that co-signs splits and pays the runner's fees
//   PACK_SPLIT_RECORDS_FILE     the server's split records (one JSON line per split); the buy tries sit beside it
//   PACK_SPLIT_LOOKUP_TABLE     the lookup table of the shared payment accounts
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fetchSplitConfig, findSplitConfigPda } from "@card-margin/sdk";
import { address, createKeyPairSignerFromBytes, createSolanaRpc } from "@solana/kit";
import { rpc } from "@/lib/chain";
import { CC_API, COLLECTION, NETWORK, serverRpcUrl, USDC_MINT } from "@/lib/config";
import { checkedInVerdict } from "../packCoreVerdicts";
import { currentPacks } from "../packs";
import { collectorCrypt } from "../purchases/clients";
import { alertTo, every } from "../purchases/runtime";
import { splitChain } from "./chain";
import { mainnetPulls } from "./feed";
import type { OpenSplitDeps } from "./open";
import { buyTriesFile, splitRecords } from "./records";
import { createSplitRunner } from "./runner";

/** How often the runner reads every split and takes its next step. */
export const TICK_MS = 15_000;

const secretOf = (file: string) => new Uint8Array(JSON.parse(readFileSync(file, "utf8")));
const alert = alertTo("pack-split");

type Settings = { keyFile: string; recordsFile: string; table: string };

/** The three settings, or why splits are off; undefined when none is set (splits were not asked for). */
function settings(env: NodeJS.ProcessEnv): Settings | { off: string } | undefined {
  const keyFile = env.PACK_SPLIT_SERVER_KEY_FILE;
  const recordsFile = env.PACK_SPLIT_RECORDS_FILE;
  const table = env.PACK_SPLIT_LOOKUP_TABLE;
  if (!keyFile && !recordsFile && !table) return undefined;
  if (NETWORK !== "devnet") return { off: "Pack Splits run on devnet only" };
  if (!keyFile || !recordsFile || !table) {
    return {
      off: "PACK_SPLIT_SERVER_KEY_FILE, PACK_SPLIT_RECORDS_FILE and PACK_SPLIT_LOOKUP_TABLE are all needed",
    };
  }
  return { keyFile, recordsFile, table };
}

const KEY = Symbol.for("kasor.packSplitRunner");
const slot = globalThis as unknown as {
  [KEY]?: { timers: ReturnType<typeof setInterval>[]; lock: DatabaseSync };
};

let deps: Promise<OpenSplitDeps> | undefined;

/**
 * The open route's dependencies, only in the process whose runner lane holds the server key's lock: a split is signed only
 * where the runner that buys or refunds it reads the same records.
 */
export function openSplitDeps(env: NodeJS.ProcessEnv = process.env): Promise<OpenSplitDeps> | undefined {
  const s = settings(env);
  if (!s || "off" in s || !slot[KEY]) return undefined;
  deps ??= (async () => {
    const server = await createKeyPairSignerFromBytes(secretOf(s.keyFile));
    const records = splitRecords(s.recordsFile, alert);
    const [splitConfig] = await findSplitConfigPda();
    return {
      server,
      usdcMint: USDC_MINT,
      packs: currentPacks,
      coreShare: (code) => checkedInVerdict(NETWORK, code, false)?.share,
      pulls: mainnetPulls(),
      splitConfig: async () => {
        const c = (await fetchSplitConfig(rpc, splitConfig)).data;
        return { nextSplitId: c.nextSplitId, maxPot: c.maxPot, paused: c.paused };
      },
      blockhash: async () => (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value,
      putRecord: records.put,
    };
  })();
  return deps;
}

/**
 * Holds, for this process's life, the one lock of a server key on this machine: an exclusive SQLite lock, which the
 * system lets go when the process ends. Undefined when another process holds it. Keep the handle: closing it frees the lock.
 */
export function holdRunnerLock(serverAddress: string, dir = join(homedir(), ".local/state/kasor")) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, `pack-split-runner-${serverAddress}.lock`));
  try {
    db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;");
    return db;
  } catch {
    db.close();
    return undefined;
  }
}

/** Called once when the Node server starts (`instrumentation.ts`). Safe to call again: a running lane is kept. */
export async function startSplitRunner(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (slot[KEY]) return;
  const off = (reason: string) =>
    console.error(JSON.stringify({ level: "error", msg: "pack-split-runner-off", reason }));
  const s = settings(env);
  if (!s) return;
  if ("off" in s) return off(s.off);
  const server = await createKeyPairSignerFromBytes(secretOf(s.keyFile));
  const lock = holdRunnerLock(server.address);
  if (!lock) return off("another process runs the splits of this server key");

  const running = { timers: [] as ReturnType<typeof setInterval>[], lock };
  try {
    const cc = collectorCrypt(CC_API);
    const records = splitRecords(s.recordsFile, alert);
    const runner = createSplitRunner({
      now: Date.now,
      alert,
      buyTries: buyTriesFile(`${s.recordsFile}.tries.json`, alert),
      cc: {
        generatePack: cc.generatePack,
        openPack: cc.openPack,
        quote: async (seller, card) => {
          const res = await fetch(`${CC_API}/api/buyback`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ playerAddress: seller, nftAddress: card, sellerProgram: "card-margin" }),
            signal: AbortSignal.timeout(20_000),
          });
          return { status: res.status, body: await res.json().catch(() => ({})) };
        },
      },
      chain: splitChain({
        rpc: createSolanaRpc(serverRpcUrl()),
        rpcUrl: serverRpcUrl(),
        server,
        serverSecret: secretOf(s.keyFile),
        lookupTable: address(s.table),
        collection: COLLECTION,
        records,
      }),
    });
    every(running, "pack-split", TICK_MS, runner.tick, alert);
  } catch (error) {
    // nothing is left half started: the lock is let go, and a later start tries again
    for (const timer of running.timers) clearInterval(timer);
    lock.close();
    return off(`the runner could not start: ${String(error)}`);
  }
  slot[KEY] = running;
  console.log(JSON.stringify({ level: "info", msg: "pack-split-runner-on", everyMs: TICK_MS }));
}
