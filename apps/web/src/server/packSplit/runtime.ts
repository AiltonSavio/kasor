import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fetchSplitConfig, findSplitConfigPda } from "@kasor/sdk";
import { address, createKeyPairSignerFromBytes, createSolanaRpc } from "@solana/kit";
import { rpc } from "@/lib/chain";
import { COLLECTION, NET, NETWORK, serverRpcUrl, USDC_MINT } from "@/lib/config";
import { locateCard } from "@/lib/games/roomCards";
import { roomRpc } from "@/lib/games/roomRpc";
import type { QuestionPrices, SeatedSplit, SplitSummary } from "@/lib/packSplit/types";
import { boardStore } from "../board";
import { checkoutRecords, currentTokenPage } from "../checkout/runtime";
import { splitHandoverShare } from "../packCoreVerdicts";
import { openPacks } from "../packs";
import { cardRecord, collectorCrypt } from "../purchases/clients";
import { alertTo, every } from "../purchases/runtime";
import { servedKeeper, serveStockFrom } from "../stockSource";
import { isTokenMint } from "../tokenPack/isToken";
import { vaultApi } from "../vaultApi";
import { splitsOnBoard } from "./board";
import { splitChain } from "./chain";
import { mainnetPulls } from "./feed";
import { type OpenSplitDeps, offeredQuestions, type PriceDeps } from "./open";
import { checkedInStock } from "./packStock";
import { runnerKey as KEY, splitLaneRuns } from "./pages";
import type { StockValues } from "./pricing";
import { buyTriesFile, splitHandovers, splitRecords } from "./records";
import { createSplitRunner, type SplitRunnerDeps, type SplitView } from "./runner";
import { splitSales } from "./sales";
import { splitsWithSeat } from "./seats";
import { createStockKeeper } from "./stockKeeper";
import { listingPages, readPackStock } from "./stockRead";
import { splitOutcomes, toSummary } from "./summaries";

export const TICK_MS = 15_000;

const secretOf = (file: string) => new Uint8Array(JSON.parse(readFileSync(file, "utf8")));
const alert = alertTo("pack-split");

type Settings = { keyFile: string; recordsFile: string; table: string };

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

type Lane = {
  timers: ReturnType<typeof setInterval>[];
  lock: DatabaseSync;
  chain?: SplitRunnerDeps["chain"];
  outcomes?: ReturnType<typeof splitOutcomes>;
};
const slot = globalThis as unknown as { [KEY]?: Lane };

/** The stock readings the server took itself, beside the split records: they outlive a restart. */
function keptStock(file: string) {
  return {
    load: (): Record<string, StockValues> => {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        return {};
      }
    },
    save: (all: Record<string, StockValues>) => {
      writeFileSync(`${file}.tmp`, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    },
  };
}

/** The lane's one stock keeper, made on first use and served to the pack list: both read the same readings. */
function laneStock(recordsFile: string) {
  const served = servedKeeper();
  if (served) return served;
  const keeper = createOriginKeeper(`${recordsFile}.stock.json`);
  serveStockFrom(keeper);
  return keeper;
}

function createOriginKeeper(stockFile: string) {
  const pages = listingPages(vaultApi());
  return createStockKeeper({
    checkedIn: (code) => checkedInStock(NETWORK, code),
    read: async (pack) => {
      const result = await readPackStock(pack, pages, new Date().toISOString().slice(0, 10));
      if (typeof result !== "string")
        console.log(JSON.stringify({ level: "info", msg: "pack-stock-reread", code: pack.code, ...result }));
      return result;
    },
    packs: openPacks,
    now: Date.now,
    alert,
    kept: keptStock(stockFile),
  });
}

let pulls: PriceDeps["pulls"] | undefined;

function priceDeps(stock: Pick<ReturnType<typeof createOriginKeeper>, "stock" | "stale">): PriceDeps {
  pulls ??= mainnetPulls();
  return {
    packs: openPacks,
    handoverShare: (code) => splitHandoverShare(NETWORK, code),
    pulls,
    stock: stock.stock,
    staleStock: stock.stale,
    splitConfig: async () => {
      const [splitConfig] = await findSplitConfigPda();
      const c = (await fetchSplitConfig(rpc, splitConfig)).data;
      return { nextSplitId: c.nextSplitId, maxPot: c.maxPot, paused: c.paused };
    },
  };
}

let deps: Promise<OpenSplitDeps> | undefined;

export function openSplitDeps(env: NodeJS.ProcessEnv = process.env): Promise<OpenSplitDeps> | undefined {
  const s = settings(env);
  if (!s || "off" in s || !slot[KEY]) return undefined;
  if (deps) return deps;
  deps = (async () => {
    const server = await createKeyPairSignerFromBytes(secretOf(s.keyFile));
    const records = splitRecords(s.recordsFile, alert);
    return {
      ...priceDeps(laneStock(s.recordsFile)),
      server,
      usdcMint: USDC_MINT,
      blockhash: async () => (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value,
      putRecord: records.put,
    };
  })();
  deps.catch((error) => {
    deps = undefined;
    console.error(JSON.stringify({ level: "error", msg: "pack-split-open-failed", reason: String(error) }));
  });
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

export async function startSplitRunner(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (slot[KEY]) return;
  const off = (reason: string) =>
    console.error(JSON.stringify({ level: "error", msg: "pack-split-runner-off", reason }));
  const s = settings(env);
  if (!s) {
    // Token checkout also needs fresh stock on origins that never sign a Split.
    if (NETWORK === "devnet" && env.PACK_STOCK_FILE && !servedKeeper())
      serveStockFrom(createOriginKeeper(env.PACK_STOCK_FILE));
    return;
  }
  if ("off" in s) return off(s.off);
  const secret = secretOf(s.keyFile);
  const server = await createKeyPairSignerFromBytes(secret);
  const lock = holdRunnerLock(server.address);
  if (!lock) return off("another process runs the splits of this server key");

  const running: Lane = { timers: [], lock };
  try {
    // The lock belongs to the signer identified before acquisition.
    if (!Buffer.from(secret).equals(secretOf(s.keyFile))) throw new Error("server key changed while locking");
    const cc = collectorCrypt();
    const records = splitRecords(s.recordsFile, alert);
    const outcomes = splitOutcomes(`${s.recordsFile}.outcomes.jsonl`);
    const chain = splitChain({
      rpc: createSolanaRpc(serverRpcUrl()),
      rpcUrl: serverRpcUrl(),
      server,
      lookupTable: address(s.table),
      collection: COLLECTION,
      records,
      isToken: async (mint) => !!currentTokenPage(mint) || (await isTokenMint(mint)),
    });
    running.chain = chain;
    running.outcomes = outcomes;
    const handovers = splitHandovers(`${s.recordsFile}.handovers.jsonl`, alert);
    const runner = createSplitRunner({
      now: Date.now,
      alert,
      outcomes,
      handovers,
      buyTries: buyTriesFile(`${s.recordsFile}.tries.json`, alert),
      cc: {
        generatePack: cc.generatePack,
        openPack: cc.openPack,
        quote: async (seller, card) => {
          const res = await vaultApi()("/api/buyback", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ playerAddress: seller, nftAddress: card, sellerProgram: "kasor" }),
            signal: AbortSignal.timeout(20_000),
          });
          return { status: res.status, body: await res.json().catch(() => ({})) };
        },
        population: cardRecord(NET.marketApi),
      },
      chain,
    });
    if (env.KASOR_MODE !== "held") {
      every(running, "pack-split", TICK_MS, runner.tick, alert);
      const putOnBoard = splitsOnBoard({
        network: NETWORK,
        outcomes,
        board: boardStore,
        landedAt: chain.landedAt,
        alert,
      });
      every(running, "pack-split-board", TICK_MS, putOnBoard, alert);
      const read = roomRpc(serverRpcUrl());
      const openSales = splitSales({
        outcomes,
        signed: (split) =>
          handovers
            .all()
            .filter((h) => h.view.address === split)
            .map((h) => h.signature),
        store: () => checkoutRecords()?.store,
        holderOf: async (card) => (await locateCard(read, address(card)))?.owner,
        landedAt: chain.landedAt,
        movedAt: chain.movedAt,
        now: Date.now,
        alert,
      });
      every(running, "pack-split-sales", TICK_MS, openSales, alert);
    }
  } catch (error) {
    for (const timer of running.timers) clearInterval(timer);
    lock.close();
    return off(`the runner could not start: ${String(error)}`);
  }
  slot[KEY] = running;
  laneStock(s.recordsFile);
  console.log(JSON.stringify({ level: "info", msg: "pack-split-runner-on", everyMs: TICK_MS }));
}

const CONFIG_FOR_MS = 30_000;
let config: { at: number; value: ReturnType<OpenSplitDeps["splitConfig"]> } | undefined;

/** The split settings for a price list: read at most every 30 s, since every pack screen asks. Opening reads them fresh. */
function configFor(deps: PriceDeps) {
  if (!config || Date.now() - config.at > CONFIG_FOR_MS) {
    const value = deps.splitConfig();
    value.catch(() => {
      config = undefined;
    });
    config = { at: Date.now(), value };
  }
  return config.value;
}

const READ_FOR_MS = 5_000;
const FRESH_MS = 1_000;
let read: { at: number; splits: Promise<SplitView[]> } | undefined;

/**
 * A pack's Answer prices, with the stock reading its tier question is priced from so anyone can check them. A server that
 * opens no split still quotes them, with `open` false.
 */
export async function splitPrices(
  code: string,
): Promise<{ questions: QuestionPrices[]; stock: StockValues | undefined; open: boolean } | undefined> {
  const opening = splitReads() && openSplitDeps();
  const keeper = servedKeeper();
  if (!opening && (NETWORK !== "devnet" || !keeper)) return undefined;
  const from = opening ? await opening : keeper && priceDeps(keeper);
  if (!from) return undefined;
  const questions = await offeredQuestions(code, { ...from, splitConfig: () => configFor(from) });
  return { questions, stock: from.stock(code), open: !!opening && splitLaneRuns() };
}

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
    async open(code: string): Promise<SplitSummary[]> {
      return (await splits()).filter((s) => s.machine === code && s.state === "Open").map(toSummary);
    },
    async mine(player: string): Promise<SeatedSplit[]> {
      const live = (await splits()).map(toSummary);
      const decided = outcomes.all().filter((s) => s.outcome);
      const mine = splitsWithSeat(player, live, decided, Math.floor(Date.now() / 1000));
      if (mine.length === 0) return [];
      const packs = await (await opening).packs();
      return mine.map((split) => ({ split, pack: packs.find((p) => p.code === split.machine) }));
    },
    async one(address: string): Promise<SplitSummary | undefined> {
      const find = async () => (await splits()).find((s) => s.address === address);
      const decided = () => outcomes.byAddress(address);
      const live = await find();
      if (live) return toSummary(live);
      const known = decided();
      if (known || !read || Date.now() - read.at < FRESH_MS) return known;
      // A split opened since the list was read is not on it yet: read the chain again before saying it is not there.
      read = undefined;
      const fresh = await find();
      return fresh ? toSummary(fresh) : decided();
    },
  };
}
