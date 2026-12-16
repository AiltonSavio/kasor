// Reads every offered pack's whole stock from Collector Crypt, tier by tier, and writes each tier's count, average
// insured value and Cards per franchise to src/server/packSplit/pack-stock.json: what the tier question of a Pack
// Split is priced from, and what a pack's contents and name (Mixed under nine in ten of its franchise) are read from.
// Run from apps/web: `pnpm exec tsx scripts/read-pack-stock.ts [devnet|mainnet] [code ...]`. One request a second;
// devnet's 33 packs hold about 53,000 Cards, 100 a page, so a full run takes about ten minutes. A pack whose listing
// disagrees with what it states (a Card outside its tier's range, a count or an expected value that does not match)
// is reported and left out. The server takes the same reading itself when a recorded one goes stale (stockKeeper.ts);
// this script refreshes the recorded ones.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Pack, TIER_KEYS } from "../src/lib/packs";
import type { StockValues } from "../src/server/packSplit/pricing";
import { listingPages, readPackStock } from "../src/server/packSplit/stockRead";
import { vaultApi } from "../src/server/vaultApi";

const network = process.argv[2] === "mainnet" ? "mainnet" : "devnet";
const only = process.argv.slice(3);
const api =
  network === "mainnet" ? "https://gacha.collectorcrypt.com" : "https://dev-gacha.collectorcrypt.com";
const site = process.env.BASE_URL ?? "https://devnet.kasor.app";
const file = new URL("../src/server/packSplit/pack-stock.json", import.meta.url);

type Machine = {
  code: string;
  ev?: number;
  odds: Record<string, number>;
  stock: Record<string, number>;
  tierRanges: Record<string, { start: number; end: number }>;
};

const get = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
};

/** What Collector Crypt states for a machine, in the shape the server's own reread reads a pack in. */
const stated = (machine: Machine): Pick<Pack, "code" | "tiers" | "ev"> => ({
  code: machine.code,
  ...(machine.ev === undefined ? {} : { ev: machine.ev }),
  tiers: TIER_KEYS.map((key) => ({
    key,
    odds: machine.odds[key] ?? 0,
    from: machine.tierRanges[key]?.start ?? 0,
    to: machine.tierRanges[key]?.end ?? 0,
    stock: machine.stock[key] ?? 0,
  })),
});
const pages = listingPages(vaultApi({ api, network }));
const read = (machine: Machine) =>
  readPackStock(stated(machine), pages, new Date().toISOString().slice(0, 10));

const offered = ((await get(`${site}/api/packs`)).packs as { code: string }[]).map((p) => p.code);
const machines = new Map(((await get(`${api}/api/machines`)).machines as Machine[]).map((m) => [m.code, m]));
const table = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, StockValues>>;
const left: string[] = [];
for (const code of only.length > 0 ? only : offered) {
  const machine = machines.get(code);
  const result = machine ? await read(machine).catch((e) => String(e)) : "not a machine";
  if (typeof result === "string") {
    left.push(`${code}: ${result}`);
    delete table[network]?.[code];
  } else {
    table[network] = { ...table[network], [code]: result };
  }
  writeFileSync(file, `${JSON.stringify(table, null, 2)}\n`);
  console.log(code, typeof result === "string" ? `LEFT OUT: ${result}` : JSON.stringify(result.tiers));
}
// The tallies' [count, cents] pairs go on one line each, as Biome lays the file out.
execFileSync("pnpm", ["exec", "biome", "format", "--write", fileURLToPath(file)], { stdio: "ignore" });
console.log(`${Object.keys(table[network] ?? {}).length} packs priced, ${left.length} left out`);
for (const line of left) console.log(line);
process.exit(left.length > 0 ? 1 : 0);
