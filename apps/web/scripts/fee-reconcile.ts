// The monthly fee reconciliation: what Collector Crypt's Earnings tab says Kasor earned on each of our machines, beside
// what Kasor's own record says, with every difference named. The operator writes the tab's figures since launch into a file:
//   { "readAt": "2027-01-31", "machines": { "yu07w_vortex_25": { "packs": 1, "packFees": "0.25", "buybackFees": "0.25", "boughtBack": 1 } } }
// then asks the running server for its record with the key it was given as CHECKOUT_RECORD_KEY:
//   KASOR_URL=<the Node server> CHECKOUT_RECORD_KEY_FILE=<key file> pnpm exec tsx scripts/fee-reconcile.ts <reading.json>
// It exits 1 when any figure differs, and 2 when it cannot read the record.
import { readFileSync } from "node:fs";
import { formatExact } from "../src/lib/money";
import type { OperatorSale } from "../src/server/checkout/operator";
import type { OwnerRipRecord } from "../src/server/checkout/routes";
import { type Figures, readEarnings, reconcile } from "../src/server/operator/reconcile";

const env = process.env;
const KASOR_URL = env.KASOR_URL?.replace(/\/$/, "");
const KEY =
  env.CHECKOUT_RECORD_KEY ??
  (env.CHECKOUT_RECORD_KEY_FILE && readFileSync(env.CHECKOUT_RECORD_KEY_FILE, "utf8").trim());
const file = process.argv[2];
if (!KASOR_URL || !KEY || !file) {
  console.error(
    "Usage: KASOR_URL=<server> CHECKOUT_RECORD_KEY_FILE=<key file> pnpm exec tsx scripts/fee-reconcile.ts <reading.json>",
  );
  process.exit(2);
}

async function kasor<T>(path: string): Promise<T> {
  const response = await fetch(`${KASOR_URL}${path}`, {
    headers: { authorization: `Bearer ${KEY}` },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.ok) return body;
  console.error(`${path} answered ${response.status}: ${body.error ?? "no record"}`);
  process.exit(2);
}

const reading = readEarnings(JSON.parse(readFileSync(file, "utf8")));
const [{ sales }, { ownerRips }] = await Promise.all([
  kasor<{ sales: OperatorSale[] }>("/api/internal/operator"),
  kasor<{ ownerRips: OwnerRipRecord[] }>("/api/internal/checkout-rips"),
]);
const { machines, differences } = reconcile(sales, reading);

const row = (f: Figures) =>
  `${String(f.packs).padStart(5)} ${formatExact(f.packFees).padStart(16)} ${formatExact(f.buybackFees).padStart(16)} ${String(f.boughtBack).padStart(5)}`;
console.log(`Earnings tab read ${reading.readAt}, beside Kasor's record since launch`);
console.log(
  `${"".padEnd(22)} ${"packs".padStart(5)} ${"pack fees".padStart(16)} ${"buyback fees".padStart(16)} ${"sold".padStart(5)}`,
);
const total = (pick: (line: (typeof machines)[number]) => Figures) =>
  machines.reduce<Figures>(
    (sum, line) => {
      const f = pick(line);
      return {
        packs: sum.packs + f.packs,
        packFees: sum.packFees + f.packFees,
        buybackFees: sum.buybackFees + f.buybackFees,
        boughtBack: sum.boughtBack + f.boughtBack,
      };
    },
    { packs: 0, packFees: 0n, buybackFees: 0n, boughtBack: 0 },
  );
for (const line of machines) {
  console.log(`${line.machine.padEnd(22)} ${row(line.kasor)}  Kasor`);
  console.log(`${"".padEnd(22)} ${row(line.earnings)}  Earnings tab`);
}
const kasorTotal = total((l) => l.kasor);
const tabTotal = total((l) => l.earnings);
console.log(`${"All machines".padEnd(22)} ${row(kasorTotal)}  Kasor`);
console.log(`${"".padEnd(22)} ${row(tabTotal)}  Earnings tab`);
const owners = ownerRips.reduce((sum, r) => sum + BigInt(r.share), 0n);
console.log(
  `Fees by Kasor's record ${formatExact(kasorTotal.packFees + kasorTotal.buybackFees)}, of which token page owners are owed ${formatExact(owners)}.`,
);
if (differences.length === 0) {
  console.log("No difference.");
} else {
  console.log(`${differences.length} difference${differences.length === 1 ? "" : "s"}:`);
  for (const d of differences)
    console.log(`  ${d.machine} ${d.field}: Kasor ${d.kasor}, Earnings tab ${d.earnings}. ${d.reason}`);
  process.exit(1);
}
