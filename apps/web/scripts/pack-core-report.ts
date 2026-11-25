// How many of a machine's cards can our program hold: Metaplex Core assets, and Collector Crypt programmable NFTs under an
// accepted rule set (a Token-program mint whose Metadata is in the verified collection)? Read-only: GET
// `getNfts`, `getAllWinners`, `/api/machines` and RPC `getMultipleAccounts`. It never calls generatePack and sends no
// transaction. Collector Crypt allows about 50 requests per ten minutes, so every request to it is spaced 13 s apart
// and the whole run takes about an hour. A machine's pool is thousands of cards, so the tier split is a SAMPLE: the
// first page of each tier, which the service sorts by insured value, highest first. The pulls column is the
// standard of the machine's last 50 real pulls (`nft_standard` on the winners feed), which is what a Player gets.
//
//   OUT=<markdown file> CACHE=<json file> pnpm exec tsx scripts/pack-core-report.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { findPnftMetadataAddress } from "@card-margin/sdk";
import { address } from "@solana/kit";
import { coreVerdict } from "../src/lib/coreShare";
import { readPnftCard } from "../src/lib/pnftCards";
import { candidateGroups, PACK_PRICE_CEILING, packPolicy, parseMachines } from "../src/lib/packs";

const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TIERS = ["common", "uncommon", "rare", "epic"] as const;
const SAMPLE = Number(process.env.SAMPLE ?? 100);
const SPACING_MS = 13_000;

const NETWORKS = {
  devnet: { cc: "https://dev-gacha.collectorcrypt.com", rpc: "https://api.devnet.solana.com" },
  mainnet: { cc: "https://gacha.collectorcrypt.com", rpc: "https://api.mainnet-beta.solana.com" },
} as const;
type Net = keyof typeof NETWORKS;

const OUT = process.env.OUT;
const CACHE = process.env.CACHE;
const cache: Record<string, unknown> = CACHE && existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
const save = () => CACHE && writeFileSync(CACHE, JSON.stringify(cache));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let requests = 0;
async function cc(net: Net, path: string): Promise<any> {
  const key = `${net}|${path}`;
  if (key in cache) return cache[key];
  await sleep(SPACING_MS);
  requests++;
  const res = await fetch(`${NETWORKS[net].cc}${path}`, { headers: { "user-agent": "card-margin-core-report" } });
  const body = res.ok ? JSON.parse(await res.text()) : { error: res.status };
  cache[key] = body;
  save();
  return body;
}

async function owners(net: Net, addresses: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < addresses.length; i += 100) {
    const batch = addresses.slice(i, i + 100);
    const key = `${net}|rpc|${batch.join(",")}`;
    let value = cache[key] as (string | null)[] | undefined;
    const fromCache = value !== undefined;
    for (let attempt = 0; !value && attempt < 5; attempt++) {
      const res = await fetch(NETWORKS[net].rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getMultipleAccounts",
          params: [batch, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }],
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { result?: { value: ({ owner: string } | null)[] } };
      if (json.result) value = json.result.value.map((a) => a?.owner ?? null);
      else await sleep(2000 * (attempt + 1));
    }
    if (!value) throw new Error("RPC would not answer");
    cache[key] = value;
    save();
    batch.forEach((a, j) => out.set(a, value?.[j] ?? "missing"));
    if (!fromCache) await sleep(1000);
  }
  return out;
}

/** Which of these mints are Collector Crypt pNFTs under an accepted rule set, by their Metadata read on `net`. */
async function pnftMints(net: Net, mints: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    const metadata = await Promise.all(batch.map((m) => findPnftMetadataAddress(address(m))));
    const key = `${net}|rpc-metadata|${batch.join(",")}`;
    let value = cache[key] as (string | null)[] | undefined;
    const fromCache = value !== undefined;
    for (let attempt = 0; !value && attempt < 5; attempt++) {
      const res = await fetch(NETWORKS[net].rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [metadata, { encoding: "base64" }] }),
      });
      const json = (await res.json().catch(() => ({}))) as { result?: { value: ({ data: [string, string] } | null)[] } };
      if (json.result) value = json.result.value.map((a) => a?.data[0] ?? null);
      else await sleep(2000 * (attempt + 1));
    }
    if (!value) throw new Error("RPC would not answer");
    cache[key] = value;
    save();
    batch.forEach((m, j) => {
      const data = value?.[j];
      const card = data ? readPnftCard(new Uint8Array(Buffer.from(data, "base64"))) : undefined;
      if (card?.borrowable && card.mint === m) found.add(m);
    });
    if (!fromCache) await sleep(1000);
  }
  return found;
}

type Row = {
  code: string;
  price: number;
  odds: Record<string, number>;
  tiers: Record<string, { core: number; n: number }>;
  pulls: { core: number; n: number; other: Record<string, number>; unknown: number };
};

const rows: Record<Net, Row[]> = { devnet: [], mainnet: [] };

for (const net of Object.keys(NETWORKS) as Net[]) {
  const body = await cc(net, "/api/machines");
  const list = parseMachines(body);
  const names = Object.fromEntries(
    (body.machines ?? []).flatMap((m: { code?: string; name?: string }) => (m.code && m.name ? [[m.code, m.name]] : [])),
  );
  const groups = candidateGroups(list, PACK_PRICE_CEILING, names, packPolicy(net).partnerMachines);
  for (const pack of groups.flat()) {
    const oddsOf = Object.fromEntries(pack.tiers.map((t) => [t.key, t.odds]));
    const row: Row = { code: pack.code, price: pack.price, odds: oddsOf, tiers: {}, pulls: { core: 0, n: 0, other: {}, unknown: 0 } };
    for (const tier of TIERS) {
      const page = await cc(net, `/api/getNfts?code=${pack.code}&rarity=${tier}&limit=${SAMPLE}`);
      const addrs: string[] = (page.nfts ?? []).map((n: { nft_address?: string; id?: string }) => n.nft_address ?? n.id);
      if (addrs.length === 0) {
        row.tiers[tier] = { core: 0, n: 0 };
        continue;
      }
      const o = await owners(net, addrs);
      const pnfts = await pnftMints(net, addrs.filter((a) => o.get(a) === TOKEN));
      row.tiers[tier] = { core: addrs.filter((a) => o.get(a) === CORE || pnfts.has(a)).length, n: addrs.length };
    }
    const winners = await cc(net, `/api/getAllWinners?packType=${pack.code}&count=50`);
    for (const w of winners.data ?? []) {
      const standard = w?.nft?.nft_standard;
      row.pulls.n++;
      if (typeof standard !== "string" || standard.length === 0) row.pulls.unknown++;
      else if (standard === "core" || standard === "pnft") row.pulls.core++;
      else row.pulls.other[standard] = (row.pulls.other[standard] ?? 0) + 1;
    }
    rows[net].push(row);
    console.log(net, pack.code, JSON.stringify(row.tiers), `pulls ${row.pulls.core}/${row.pulls.n}`);
  }
}

const pct = (a: number, b: number) => (b === 0 ? "-" : `${Math.round((100 * a) / b)}%`);
const lines: string[] = [
  "# Which packs give a Card we can hold (Core or Collector Crypt pNFT)",
  "",
  `Date: ${new Date().toISOString().slice(0, 10)}. Script: \`apps/web/scripts/pack-core-report.ts\` (read-only: GET \`/api/machines\`, \`getNfts\`, \`getAllWinners\` and RPC \`getMultipleAccounts\`; no \`generatePack\`, no transaction). ${requests} requests to Collector Crypt, spaced 13 s apart.`,
  "",
  "How to read it. **Tier sample**: the first 50 cards of each tier as `getNfts?rarity=<tier>` returns them (highest insured value first), each checked on chain: Core means the account is owned by the Core program, anything else is a Token-program mint (a pNFT or a plain token). A machine's whole pool is thousands of cards (devnet 31,096 up to $250, mainnet 256,110), too many to read under the limit, so this is a sample, biased to the most valuable cards of each tier. **Last 50 pulls**: `nft_standard` of the machine's 50 most recent pulls from the winners feed, which is what Players actually received. **Expected Core** weights the tier-sample shares by the machine's published tier odds.",
  "",
];
for (const net of Object.keys(NETWORKS) as Net[]) {
  lines.push(`## ${net}`, "", "| Machine | Price | Common | Uncommon | Rare | Epic | Expected supported | Last 50 pulls supported | Pulls not supported | The rule (shown at 90%) |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rows[net]) {
    let expected = 0;
    let weight = 0;
    for (const t of TIERS) {
      const s = r.tiers[t];
      if (s && s.n > 0) {
        expected += (r.odds[t] ?? 0) * (s.core / s.n);
        weight += r.odds[t] ?? 0;
      }
    }
    const cell = (t: string) => (r.tiers[t]?.n ? `${r.tiers[t].core}/${r.tiers[t].n}` : "none");
    const other = Object.entries(r.pulls.other).map(([k, v]) => `${k} ${v}`).join(", ") || "-";
    const notCore = Object.values(r.pulls.other).reduce((a, b) => a + b, 0);
    const v = coreVerdict({
      pulls: { supported: r.pulls.core, unsupported: notCore, unknown: r.pulls.unknown },
      tiers: (Object.keys(r.tiers) as ("common" | "uncommon" | "rare" | "epic")[]).map((tier) => ({ tier, supported: r.tiers[tier]?.core ?? 0, n: r.tiers[tier]?.n ?? 0 })),
      odds: r.odds,
    });
    const rule = v.shown === undefined ? "unknown" : `${v.shown ? "SHOWN" : "hidden"} ${Math.round((v.share ?? 0) * 100)}% by ${v.method}`;
    lines.push(
      `| ${r.code} | $${r.price} | ${cell("common")} | ${cell("uncommon")} | ${cell("rare")} | ${cell("epic")} | ${weight ? pct(expected, weight) : "-"} | ${r.pulls.core}/${r.pulls.n} (${pct(r.pulls.core, r.pulls.n)}) | ${other} | ${rule} |`,
    );
  }
  lines.push("");
}
const text = lines.join("\n");
if (OUT) writeFileSync(OUT, text);
console.log(text);
