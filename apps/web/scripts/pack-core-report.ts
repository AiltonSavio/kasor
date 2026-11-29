// How many of a machine's cards can our program hold: Metaplex Core assets, and Collector Crypt programmable NFTs under an
// accepted rule set (a Token-program mint whose Metadata is in the verified collection)? Read-only: GET
// `getNfts`, `getAllWinners`, `/api/machines` and RPC `getMultipleAccounts`. It never calls generatePack and sends no
// transaction. Collector Crypt allows about 50 requests per ten minutes, so every request to it is spaced 13 s apart
// and the whole run takes about an hour. A machine's pool is thousands of cards, so the tier split is a SAMPLE: the
// first page of each tier, which the service sorts by insured value, highest first. The pulls column is the
// standard of the machine's last 50 real pulls (`nft_standard` on the winners feed), which is what a Player gets.
//
// It also writes the verdicts the app serves (`src/server/pack-core.json`), so the pack row needs no Core check at start.
// Refreshing them is rerunning this script and committing the JSON; a machine the JSON does not list is checked live.
//
//   OUT=<markdown file> CACHE=<json file> [NETWORKS=devnet] pnpm pack-core
//
// `MACHINES=pokemon_50,pokemon_250` reads only those machines and writes nothing but OUT: no checked-in verdicts, no fixture,
// and no generatePack probe, so a partial run cannot overwrite the full table.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { findPnftMetadataAddress } from "@card-margin/sdk";
import { address } from "@solana/kit";
import { PROBE_ADDRESS } from "../src/lib/config";
import { coreVerdict } from "../src/lib/coreShare";
import { readPnftCard } from "../src/lib/pnftCards";
import { candidates, franchiseShare, packPolicy, parseMachines } from "../src/lib/packs";
import type { CheckedInVerdicts } from "../src/server/packCoreVerdicts";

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
const VERDICTS_FILE = new URL("../src/server/pack-core.json", import.meta.url);
const ONLY = new Set((process.env.NETWORKS ?? "devnet,mainnet").split(","));
const MACHINES = process.env.MACHINES ? new Set(process.env.MACHINES.split(",")) : undefined;
const CACHE = process.env.CACHE;
const cache: Record<string, unknown> = CACHE && existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
const save = () => CACHE && writeFileSync(CACHE, JSON.stringify(cache));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let requests = 0;
async function cc(net: Net, path: string): Promise<any> {
  const key = `${net}|${path}`;
  if (key in cache) return cache[key];
  // A refusal (the app's own probes share the limit) is waited out and asked again, never cached as an answer.
  for (let attempt = 0; ; attempt++) {
    await sleep(attempt === 0 ? SPACING_MS : 60_000);
    requests++;
    const res = await fetch(`${NETWORKS[net].cc}${path}`, { headers: { "user-agent": "card-margin-core-report" } });
    if (res.ok) {
      const body = JSON.parse(await res.text());
      cache[key] = body;
      save();
      return body;
    }
    if (attempt >= 5) throw new Error(`${path} answered ${res.status}`);
  }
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
  /** `core` counts Core assets and accepted pNFTs; `pnft` the accepted pNFTs alone. */
  tiers: Record<string, { core: number; pnft: number; n: number }>;
  pulls: { core: number; pnft: number; n: number; other: Record<string, number>; unknown: number };
  /** Per tier, how many sampled cards carry the pack's own franchise in Collector Crypt's "Category" attribute. */
  franchise: Record<string, { match: number; n: number }>;
};

const rows: Record<Net, Row[]> = { devnet: [], mainnet: [] };

for (const net of (Object.keys(NETWORKS) as Net[]).filter((n) => ONLY.has(n))) {
  const body = await cc(net, "/api/machines");
  // The list the verdicts are written from, kept beside the tests: one checks the verdicts cover every machine in it.
  if (net === "devnet" && !MACHINES) {
    writeFileSync(new URL("../test/fixtures/pack-core-machines-devnet.json", import.meta.url), `${JSON.stringify(body, null, 1)}\n`);
  }
  const list = parseMachines(body);
  const names = Object.fromEntries(
    (body.machines ?? []).flatMap((m: { code?: string; name?: string }) => (m.code && m.name ? [[m.code, m.name]] : [])),
  );
  for (const pack of candidates(list, names, packPolicy(net).partnerMachines)) {
    if (MACHINES && !MACHINES.has(pack.code)) continue;
    const oddsOf = Object.fromEntries(pack.tiers.map((t) => [t.key, t.odds]));
    const row: Row = { code: pack.code, price: pack.price, odds: oddsOf, tiers: {}, pulls: { core: 0, pnft: 0, n: 0, other: {}, unknown: 0 }, franchise: {} };
    const own = new Set(pack.category.cc ?? []);
    for (const tier of TIERS) {
      const page = await cc(net, `/api/getNfts?code=${pack.code}&rarity=${tier}&limit=${SAMPLE}`);
      const addrs: string[] = (page.nfts ?? []).map((n: { nft_address?: string; id?: string }) => n.nft_address ?? n.id);
      const categories: (string | undefined)[] = (page.nfts ?? []).map(
        (n: { attributes?: { trait_type?: string; value?: string }[] }) =>
          n.attributes?.find((a) => a.trait_type === "Category")?.value,
      );
      if (own.size > 0) row.franchise[tier] = { match: categories.filter((c) => c !== undefined && own.has(c)).length, n: addrs.length };
      if (addrs.length === 0) {
        row.tiers[tier] = { core: 0, pnft: 0, n: 0 };
        continue;
      }
      const o = await owners(net, addrs);
      const pnfts = await pnftMints(net, addrs.filter((a) => o.get(a) === TOKEN));
      row.tiers[tier] = {
        core: addrs.filter((a) => o.get(a) === CORE || pnfts.has(a)).length,
        pnft: addrs.filter((a) => pnfts.has(a)).length,
        n: addrs.length,
      };
    }
    const winners = await cc(net, `/api/getAllWinners?packType=${pack.code}&count=50`);
    for (const w of winners.data ?? []) {
      const standard = w?.nft?.nft_standard;
      row.pulls.n++;
      if (typeof standard !== "string" || standard.length === 0) row.pulls.unknown++;
      else if (standard === "core" || standard === "pnft") {
        row.pulls.core++;
        if (standard === "pnft") row.pulls.pnft++;
      }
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
for (const net of (Object.keys(NETWORKS) as Net[]).filter((n) => ONLY.has(n))) {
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
    const v = verdictsOf(r).pnft;
    let rule = "unknown";
    if (v?.unsupportedObserved) rule = "SHOWN by odds; unsupported pull observed, rate unknown";
    else if (v?.share !== undefined) rule = `${v.shown ? "SHOWN" : "hidden"} ${pct(v.share, 1)} by ${v.method}`;
    lines.push(
      `| ${r.code} | $${r.price} | ${cell("common")} | ${cell("uncommon")} | ${cell("rare")} | ${cell("epic")} | ${weight ? pct(expected, weight) : "-"} | ${r.pulls.core}/${r.pulls.n} (${pct(r.pulls.core, r.pulls.n)}) | ${other} | ${rule} |`,
    );
  }
  lines.push("");
}
/**
 * The verdict the app serves, decided by the app's own rule (`coreVerdict`) twice: with accepted pNFTs counted, for when the
 * Attestor lends against them, and with them counted as Cards the app cannot hold, for when it does not. A pNFT pull counts only
 * when the tier sample found accepted pNFTs of this machine, as in `machineVerdict`.
 */
function verdictsOf(r: Row) {
  const notCore = Object.values(r.pulls.other).reduce((a, b) => a + b, 0);
  const compressed = Object.entries(r.pulls.other).reduce((a, [k, v]) => a + (k.startsWith("cnft") ? v : 0), 0);
  const tierKeys = Object.keys(r.tiers) as ("common" | "uncommon" | "rare" | "epic")[];
  const confirmed = tierKeys.some((t) => (r.tiers[t]?.pnft ?? 0) > 0);
  const decide = (pnftOn: boolean) => {
    const pnftPulls = pnftOn && confirmed ? 0 : r.pulls.pnft;
    const v = coreVerdict({
      pulls: {
        supported: r.pulls.core - pnftPulls,
        unsupported: notCore + (pnftOn ? 0 : pnftPulls),
        unconfirmedPnft: pnftOn ? pnftPulls : 0,
        ...(compressed > 0 ? { compressed } : {}),
        unknown: r.pulls.unknown,
      },
      tiers: tierKeys.map((tier) => ({
        tier,
        supported: (r.tiers[tier]?.core ?? 0) - (pnftOn ? 0 : (r.tiers[tier]?.pnft ?? 0)),
        n: r.tiers[tier]?.n ?? 0,
      })),
      odds: r.odds,
    });
    return v.shown === undefined ? undefined : v;
  };
  return { core: decide(false), pnft: decide(true) };
}

const previous: CheckedInVerdicts = existsSync(VERDICTS_FILE)
  ? JSON.parse(readFileSync(VERDICTS_FILE, "utf8"))
  : { devnet: {}, mainnet: {} };
const date = new Date().toISOString().slice(0, 10);
for (const net of (Object.keys(NETWORKS) as Net[]).filter((n) => ONLY.has(n))) {
  previous[net] = Object.fromEntries(
    rows[net].flatMap((r) => {
      const v = verdictsOf(r);
      const franchise = franchiseShare(
        (Object.keys(r.franchise) as ("common" | "uncommon" | "rare" | "epic")[]).map((tier) => ({ tier, ...(r.franchise[tier] ?? { match: 0, n: 0 }) })),
        r.odds,
      );
      return v.core && v.pnft
        ? [[r.code, { date, core: v.core, pnft: v.pnft, ...(franchise === undefined ? {} : { franchise: Math.round(franchise * 1000) / 1000 }) }]]
        : [];
    }),
  );
}
if (!MACHINES) writeFileSync(VERDICTS_FILE, `${JSON.stringify(previous, null, 2)}\n`);

// The probes' last known answers, so a restarted server offers what could be ripped (src/server/pack-probes.json, devnet only:
// mainnet sends no made-up pack requests). Switched off comes read-only from /api/status. Empty has no read-only signal, so each
// open machine is asked once per run from the one fixed PROBE_ADDRESS (see its comment in src/lib/config.ts); an unclear answer,
// such as "Too many pending packs", keeps the old one.
if (ONLY.has("devnet") && !MACHINES) {
  const PROBES_FILE = new URL("../src/server/pack-probes.json", import.meta.url);
  const probes: { devnet: Record<string, { rippable: boolean; at: number }> } = existsSync(PROBES_FILE)
    ? JSON.parse(readFileSync(PROBES_FILE, "utf8"))
    : { devnet: {} };
  const status = (await (await fetch(`${NETWORKS.devnet.cc}/api/status`)).json()) as { gachas?: { code: string; status: string }[] };
  const closed = new Set((status.gachas ?? []).filter((g) => g.status === "closed").map((g) => g.code));
  for (const r of rows.devnet) {
    if (closed.has(r.code)) {
      probes.devnet[r.code] = { rippable: false, at: Date.now() };
      console.log("probe", r.code, "closed (read-only status)");
      continue;
    }
    await sleep(SPACING_MS);
    requests++;
    const res = await fetch(`${NETWORKS.devnet.cc}/api/generatePack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerAddress: PROBE_ADDRESS, packType: r.code, turbo: false }),
    });
    const body = (await res.json().catch(() => ({}))) as { memo?: unknown; details?: unknown; error?: unknown };
    const said = `${String(body.details ?? "")} ${String(body.error ?? "")}`;
    const rippable = typeof body.memo === "string" ? true : /machine is (empty|low|off)/i.test(said) ? false : undefined;
    console.log("probe", r.code, rippable ?? said.trim());
    if (rippable !== undefined) probes.devnet[r.code] = { rippable, at: Date.now() };
  }
  writeFileSync(PROBES_FILE, `${JSON.stringify(probes, null, 2)}\n`);
}

const text = lines.join("\n");
if (OUT) writeFileSync(OUT, text);
console.log(text);
