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
import type { QuestionPrices, SplitSummary } from "@/lib/packSplit/types";
import { checkedInVerdict } from "../packCoreVerdicts";
import { currentPacks } from "../packs";
import { collectorCrypt } from "../purchases/clients";
import { alertTo, every } from "../purchases/runtime";
import { splitChain } from "./chain";
import { mainnetPulls } from "./feed";
import { MIN_CORE_SHARE, type OpenSplitDeps } from "./open";
import { answerOdds, priceQuestion, type QuestionId, splitQuestion } from "./pricing";

const QUESTION_IDS: readonly QuestionId[] = ["gen1", "beat-the-pack", "grade", "tier"];

import { buyTriesFile, splitRecords } from "./records";
import { createSplitRunner, type SplitRunnerDeps, type SplitView } from "./runner";
import { splitOutcomes, toSummary } from "./summaries";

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
type Lane = {
  timers: ReturnType<typeof setInterval>[];
  lock: DatabaseSync;
  chain?: SplitRunnerDeps["chain"];
  outcomes?: ReturnType<typeof splitOutcomes>;
};
const slot = globalThis as unknown as { [KEY]?: Lane };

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

  const running: Lane = { timers: [], lock };
  try {
    const cc = collectorCrypt(CC_API);
    const records = splitRecords(s.recordsFile, alert);
    const outcomes = splitOutcomes(`${s.recordsFile}.outcomes.jsonl`);
    const chain = splitChain({
      rpc: createSolanaRpc(serverRpcUrl()),
      rpcUrl: serverRpcUrl(),
      server,
      serverSecret: secretOf(s.keyFile),
      lookupTable: address(s.table),
      collection: COLLECTION,
      records,
      onConfirmed: outcomes.put,
    });
    running.chain = chain;
    running.outcomes = outcomes;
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
      chain,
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

/** How long one read of every split serves the routes. */
const READ_FOR_MS = 5_000;
let read: { at: number; splits: Promise<SplitView[]> } | undefined;

/**
 * What the app's Pack Split routes read: a pack's questions at today's prices, the splits filling on a pack, and one split.
 * Undefined unless this process runs the lane, like the open route.
 */
export function splitReads() {
  const lane = slot[KEY];
  const opening = openSplitDeps();
  if (!lane?.chain || !lane.outcomes || !opening) return undefined;
  const { chain, outcomes } = lane;
  const splits = () => {
    if (!read || Date.now() - read.at > READ_FOR_MS) {
      const fresh = chain.splits();
      fresh.catch(() => {
        read = undefined;
      });
      read = { at: Date.now(), splits: fresh };
    }
    return read.splits;
  };
  return {
    async prices(code: string): Promise<QuestionPrices[]> {
      const deps = await opening;
      const machine = (await deps.packs()).find((p) => p.code === code);
      if (!machine || (deps.coreShare(code) ?? 0) < MIN_CORE_SHARE) return [];
      const history = await deps.pulls(code);
      if (!history) return [];
      const pot = BigInt(Math.round(machine.price * 1_000_000));
      return QUESTION_IDS.flatMap((id) => {
        const question = splitQuestion(id, machine);
        const prices = priceQuestion(question, history.cards, pot);
        if (!prices) return [];
        const odds = answerOdds(question, history.cards);
        return [
          {
            id,
            title: question.title,
            answers: question.answers.map((label, i) => ({
              label,
              price: String(prices[i]),
              odds: odds[i] ?? 0,
            })),
          },
        ];
      });
    },
    async open(code: string): Promise<SplitSummary[]> {
      return (await splits()).filter((s) => s.machine === code && s.state === "Open").map(toSummary);
    },
    async one(address: string): Promise<SplitSummary | undefined> {
      const live = (await splits()).find((s) => s.address === address);
      return live ? toSummary(live) : outcomes.byAddress(address);
    },
  };
}
