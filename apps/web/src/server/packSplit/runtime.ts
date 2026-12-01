// The real dependencies of Pack Splits (ticket 77): the open route's, and the runner lane started with the server. Devnet
// only for now: the mainnet program has no Pack Split, and the runner must not ask Collector Crypt's live service for packs.
//   PACK_SPLIT_SERVER_KEY_FILE  the server key that co-signs splits and pays the runner's fees
//   PACK_SPLIT_RECORDS_FILE     the server's split records (one JSON line per split)
//   PACK_SPLIT_LOOKUP_TABLE     the lookup table of the shared payment accounts (the runner only)
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fetchSplitConfig, findSplitConfigPda } from "@card-margin/sdk";
import { address, createKeyPairSignerFromBytes, createSolanaRpc } from "@solana/kit";
import { rpc } from "@/lib/chain";
import { CC_API, COLLECTION, NETWORK, serverRpcUrl, USDC_MINT } from "@/lib/config";
import { currentPacks } from "../packs";
import { collectorCrypt } from "../purchases/clients";
import { alertTo, every } from "../purchases/runtime";
import { splitChain } from "./chain";
import { mainnetPulls } from "./feed";
import type { OpenSplitDeps } from "./open";
import { splitRecords } from "./records";
import { createSplitRunner } from "./runner";

/** How often the runner reads every split and takes its next step. */
export const TICK_MS = 15_000;

const secretOf = (file: string) => new Uint8Array(JSON.parse(readFileSync(file, "utf8")));
let deps: Promise<OpenSplitDeps> | undefined;

export function openSplitDeps(env: NodeJS.ProcessEnv = process.env): Promise<OpenSplitDeps> | undefined {
  const keyFile = env.PACK_SPLIT_SERVER_KEY_FILE;
  const recordsFile = env.PACK_SPLIT_RECORDS_FILE;
  if (NETWORK !== "devnet" || !keyFile || !recordsFile) return undefined;
  deps ??= (async () => {
    const server = await createKeyPairSignerFromBytes(secretOf(keyFile));
    const records = splitRecords(recordsFile);
    const [splitConfig] = await findSplitConfigPda();
    return {
      server,
      usdcMint: USDC_MINT,
      packs: currentPacks,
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

/** True when this process now holds the lock; false when a live process holds it. */
function holdLock(file: string): boolean {
  try {
    writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 });
  } catch {
    const pid = Number(readFileSync(file, "utf8"));
    try {
      if (pid !== process.pid) process.kill(pid, 0);
      return pid === process.pid;
    } catch {
      writeFileSync(file, String(process.pid), { mode: 0o600 });
    }
  }
  process.once("exit", () => rmSync(file, { force: true }));
  return true;
}

const KEY = Symbol.for("kasor.packSplitRunner");
const slot = globalThis as unknown as { [KEY]?: { timers: ReturnType<typeof setInterval>[] } };

/** Called once when the Node server starts (`instrumentation.ts`). Safe to call again: a running lane is kept. */
export async function startSplitRunner(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (slot[KEY]) return;
  const keyFile = env.PACK_SPLIT_SERVER_KEY_FILE;
  const recordsFile = env.PACK_SPLIT_RECORDS_FILE;
  const table = env.PACK_SPLIT_LOOKUP_TABLE;
  if (!keyFile && !recordsFile && !table) return;
  const off = (reason: string) =>
    console.error(JSON.stringify({ level: "error", msg: "pack-split-runner-off", reason }));
  if (NETWORK !== "devnet") return off("Pack Splits run on devnet only");
  if (!keyFile || !recordsFile || !table) {
    return off(
      "PACK_SPLIT_SERVER_KEY_FILE, PACK_SPLIT_RECORDS_FILE and PACK_SPLIT_LOOKUP_TABLE are all needed",
    );
  }
  if (!holdLock(`${recordsFile}.lock`)) return off("another process runs the splits of these records");

  const running = { timers: [] as ReturnType<typeof setInterval>[] };
  slot[KEY] = running;
  const alert = alertTo("pack-split");
  const cc = collectorCrypt(CC_API);
  const runner = createSplitRunner({
    now: Date.now,
    alert,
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
      server: await createKeyPairSignerFromBytes(secretOf(keyFile)),
      serverSecret: secretOf(keyFile),
      lookupTable: address(table),
      collection: COLLECTION,
      records: splitRecords(recordsFile),
    }),
  });
  every(running, "pack-split", TICK_MS, runner.tick, alert);
  console.log(JSON.stringify({ level: "info", msg: "pack-split-runner-on", everyMs: TICK_MS }));
}
