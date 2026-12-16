// Prints each of Kasor's own mainnet machines as the vault states it now, and whether mainnet offers it. Read-only: one
// GET of the keyed `/api/v1/machines`, nothing bought. The partner key is read as the server reads it and never printed.
//   CC_PARTNER_KEY_FILE=<key file> pnpm exec tsx scripts/check-own-machines.ts
// Exit 1 when the list cannot be read or a machine in OWN_MACHINES is missing from it.
import { NETWORKS } from "../src/lib/config";
import { OWN_MACHINES } from "../src/lib/ownMachines";
import { listableOwnMachines, TIER_KEYS } from "../src/lib/packs";
import { vaultApi } from "../src/server/vaultApi";

type Answer = {
  code?: string;
  enabled?: boolean;
  price?: number;
  ev?: number | null;
  partnerFee?: number;
  instantBuyback?: number;
  stock?: Record<string, number>;
  sells?: boolean;
  blockedCode?: string | null;
};

const res = await vaultApi({ network: "mainnet", api: NETWORKS.mainnet.ccApi })("/api/v1/machines", {
  cache: "no-store",
});
if (!res.ok) {
  console.error(`FAIL: /api/v1/machines answered ${res.status} ${await res.text()}`);
  process.exit(1);
}
const body = (await res.json()) as { machines?: Answer[] };
const answers = body.machines ?? [];
const offered = new Map(listableOwnMachines(body, () => undefined).map((p) => [p.code, p]));
const byCode = new Map(answers.flatMap((m) => (m.code ? [[m.code, m] as const] : [])));

const money = (n: number | null | undefined) => (typeof n === "number" ? n.toFixed(2) : "-");
const rows = Object.entries(OWN_MACHINES).map(([code, base]) => {
  const m = byCode.get(code);
  return {
    code,
    base,
    name: offered.get(code)?.name ?? "",
    price: money(m?.price),
    ev: money(m?.ev),
    fee: money(m?.partnerFee),
    buyback: m?.instantBuyback === undefined ? "-" : `${m.instantBuyback}%`,
    stock: m ? TIER_KEYS.map((t) => m.stock?.[t] ?? 0).join("/") : "-",
    state: !m
      ? "not listed"
      : m.sells
        ? "sells"
        : `${m.enabled ? "on" : "off"}, ${m.blockedCode ?? "no sale"}`,
    offered: offered.has(code) ? "yes" : "no",
  };
});
console.table(rows);

const strangers = answers.flatMap((m) => (m.code && !(m.code in OWN_MACHINES) ? [m.code] : []));
if (strangers.length)
  console.log(`Listed by the vault, not in OWN_MACHINES (never offered): ${strangers.join(", ")}`);
const missing = rows.filter((r) => r.state === "not listed").map((r) => r.code);
console.log(`${offered.size} of ${rows.length} machines offered on mainnet.`);
if (missing.length) {
  console.error(`FAIL: not in the vault's list: ${missing.join(", ")}`);
  process.exit(1);
}
console.log("PASS: every machine in OWN_MACHINES is in the vault's list.");
