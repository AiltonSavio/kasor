// One round of the Pack or Pump job, run every five minutes by a timer on the server that answers `/api/pack-or-pump`.
// It keeps its recording and the board in PACK_OR_PUMP_DIR (recording.json, board.json; point the server's
// PACK_OR_PUMP_FILE at board.json), measures new coins on CoinGecko (COINGECKO_PRO_API_KEY, else
// COINGECKO_DEMO_API_KEY) and, once a day, reads each offered pack's listing from Collector Crypt for the pack side.
//   pnpm exec tsx scripts/pack-or-pump-job.ts devnet|mainnet   (from apps/web; BASE_URL: the site whose packs are read)
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Pack } from "../src/lib/packs";
import type { PackOrPumpFile } from "../src/server/packOrPump/board";
import { coinGeckoLine } from "../src/server/packOrPump/client";
import { emptyRecord, type Recording, runRound } from "../src/server/packOrPump/job";
import { packSide, readPackValues } from "../src/server/packOrPump/packSide";
import { listingPages } from "../src/server/packSplit/stockRead";

const network = process.argv[2] === "mainnet" ? "mainnet" : "devnet";
const api = network === "mainnet" ? "https://gacha.collectorcrypt.com" : "https://dev-gacha.collectorcrypt.com";
const site = process.env.BASE_URL ?? (network === "mainnet" ? "https://kasor.app" : "https://devnet.kasor.app");
const dir = process.env.PACK_OR_PUMP_DIR ?? path.join(os.homedir(), ".local/state/kasor/pack-or-pump");
const PACKS_EVERY_SEC = 24 * 3600;

mkdirSync(dir, { recursive: true });
/** A file not written yet is undefined; one that cannot be read stops the round rather than be written over. */
const read = <T>(name: string): T | undefined => {
  const file = path.join(dir, name);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
};
/** Written whole, then moved over the old file, so the server never reads half a board. */
const write = (name: string, value: unknown) => {
  const file = path.join(dir, name);
  writeFileSync(`${file}.next`, JSON.stringify(value));
  renameSync(`${file}.next`, file);
};
const log = (msg: string, fields: Record<string, unknown>) => console.log(JSON.stringify({ msg, ...fields }));

const nowSec = Math.floor(Date.now() / 1000);
const recorded = read<Recording>("recording.json") ?? emptyRecord();
/** Once the Analyst key is refused, rounds run on the Demo key and try the Analyst key again a day later. */
const refusedLately = nowSec - (recorded.analystRefusedSec ?? 0) < 24 * 3600;
const cg = coinGeckoLine(undefined, fetch, { startOn: refusedLately ? "demo" : undefined });
const { record, board } = await runRound({ cg, nowSec, record: recorded });
write("recording.json", record);

const kept = read<PackOrPumpFile>("board.json");
let packs = kept?.packs ?? { readAtSec: 0, sides: {} };
write("board.json", { board, packs } satisfies PackOrPumpFile);
if (nowSec - packs.readAtSec >= PACKS_EVERY_SEC) {
  const listed = (await (await fetch(`${site}/api/packs`, { signal: AbortSignal.timeout(30_000) })).json()) as {
    packs: Pack[];
  };
  const pages = listingPages(api, 2_000);
  const sides = { ...packs.sides };
  for (const pack of listed.packs) {
    const side = await readPackValues(pack, pages)
      .then((values) => packSide(pack, values))
      .catch((error) => log("pack-or-pump-pack-unread", { code: pack.code, why: String(error) }));
    if (side) sides[pack.code] = side;
  }
  packs = { readAtSec: nowSec, sides };
  write("board.json", { board, packs } satisfies PackOrPumpFile);
}

const coins = Object.values(record.coins);
log("pack-or-pump-round", {
  plan: board.plan,
  source: board.source,
  heardSec: record.heardSec,
  recorded: coins.length,
  waiting: coins.filter((c) => c.step !== "done").length,
  measured: coins.filter((c) => c.result?.kind === "measured").length,
  onBoard: board.coin.coins,
  packs: Object.keys(packs.sides).length,
  requests: cg.requests,
});
