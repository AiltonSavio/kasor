// Reads every offered pack's whole stock from Collector Crypt, tier by tier, and writes each tier's count and average
// insured value to src/server/packSplit/pack-stock.json: what the tier question of a Pack Split is priced from.
// Run from apps/web: `pnpm exec tsx scripts/read-pack-stock.ts [devnet|mainnet] [code ...]`. One request a second;
// devnet's 33 packs hold about 53,000 Cards, 100 a page, so a full run takes about ten minutes. A pack whose listing
// disagrees with what it states (a Card outside its tier's range, a count or an expected value that does not match)
// is reported and left out.
import { readFileSync, writeFileSync } from "node:fs";
import { TIER_KEYS } from "../src/lib/packs";
import { type StockValues, stockMatchesEv } from "../src/server/packSplit/pricing";

const network = process.argv[2] === "mainnet" ? "mainnet" : "devnet";
const only = process.argv.slice(3);
const api = network === "mainnet" ? "https://gacha.collectorcrypt.com" : "https://dev-gacha.collectorcrypt.com";
const site = process.env.BASE_URL ?? "https://kasor-devnet.kasor.workers.dev";
const file = new URL("../src/server/packSplit/pack-stock.json", import.meta.url);
const PACE_MS = 1_000;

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
const pause = () => new Promise((done) => setTimeout(done, PACE_MS));

async function tierCents(code: string, tier: string): Promise<number[]> {
  const cents: number[] = [];
  let cursor: string | undefined;
  do {
    const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const page = await get(`${api}/api/getNfts?code=${encodeURIComponent(code)}&rarity=${tier}&limit=100${after}`);
    for (const nft of (page.nfts ?? []) as { insured_value?: unknown; rarity?: unknown }[]) {
      const value = Number(nft.insured_value);
      if (nft.rarity !== tier || !Number.isFinite(value)) throw new Error(`a ${tier} listing holds another Card`);
      cents.push(Math.round(value * 100));
    }
    cursor = page.hasMore === true && typeof page.nextCursor === "string" ? page.nextCursor : undefined;
    await pause();
  } while (cursor);
  return cents;
}

async function read(machine: Machine): Promise<StockValues | string> {
  const tiers: StockValues["tiers"] = [];
  let expected = 0;
  for (const tier of TIER_KEYS) {
    const cents = await tierCents(machine.code, tier);
    const range = machine.tierRanges[tier];
    const outside = cents.filter((c) => !range || c < range.start * 100 || c >= range.end * 100).length;
    if (outside > 0) return `${outside} ${tier} Cards are outside the tier's range`;
    if (cents.length !== machine.stock[tier]) {
      return `${tier} lists ${cents.length} Cards, the pack states ${machine.stock[tier]}`;
    }
    const meanCents = cents.length === 0 ? 0 : Math.round(cents.reduce((a, b) => a + b, 0) / cents.length);
    tiers.push({ n: cents.length, from: range?.start ?? 0, meanCents });
    expected += ((machine.odds[tier] ?? 0) * meanCents) / 100;
  }
  const stock = { date: new Date().toISOString().slice(0, 10), tiers };
  const odds = TIER_KEYS.map((tier) => machine.odds[tier] ?? 0);
  if (!stockMatchesEv(odds, stock, machine.ev)) {
    return `odds times averages give $${expected.toFixed(2)}, the pack states $${machine.ev?.toFixed(2)}`;
  }
  return stock;
}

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
console.log(`${Object.keys(table[network] ?? {}).length} packs priced, ${left.length} left out`);
for (const line of left) console.log(line);
process.exit(left.length > 0 ? 1 : 0);
