// The fee record of the pack checkout: every paid rip through an app's checkout, with its pack, Kasor's Pack Fee and the
// app's share (half of it), and each app's total. Shares are paid by hand from it.
//   CHECKOUT_DB_FILE=<file> CHECKOUT_APPS_FILE=<registry> PURCHASE_DB_FILE=<file> [NEXT_PUBLIC_NETWORK=mainnet] \
//     pnpm exec tsx scripts/checkout-fees.ts [--app <id>] [--from 2026-12-01] [--to 2027-01-01] [--json]
import { NETWORK } from "../src/lib/config";
import { formatExact } from "../src/lib/money";
import { readAppsFile } from "../src/server/checkout/apps";
import { createCheckoutRoutes } from "../src/server/checkout/routes";
import { checkoutPurchase } from "../src/server/checkout/runtime";
import { openCheckoutStore } from "../src/server/checkout/store";
import { openPurchaseStore } from "../src/server/purchases/store";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const { CHECKOUT_DB_FILE, CHECKOUT_APPS_FILE, PURCHASE_DB_FILE } = process.env;
if (!CHECKOUT_DB_FILE || !CHECKOUT_APPS_FILE || !PURCHASE_DB_FILE) {
  console.error("Set CHECKOUT_DB_FILE, CHECKOUT_APPS_FILE and PURCHASE_DB_FILE.");
  process.exit(1);
}
const from = arg("from") ? Date.parse(arg("from") as string) : 0;
const to = arg("to") ? Date.parse(arg("to") as string) : Date.now();
if (Number.isNaN(from) || Number.isNaN(to)) {
  console.error("--from and --to take dates such as 2026-12-01.");
  process.exit(1);
}

const store = openCheckoutStore({ file: CHECKOUT_DB_FILE, network: NETWORK });
const purchases = openPurchaseStore({ file: PURCHASE_DB_FILE, network: NETWORK });
const notHere = () => Promise.reject(new Error("the fee record reads no transaction"));
const routes = createCheckoutRoutes({
  network: NETWORK,
  apps: () => readAppsFile(CHECKOUT_APPS_FILE),
  store,
  now: Date.now,
  newId: () => "",
  purchaseOf: async (id) => checkoutPurchase(purchases, id),
  readSale: notHere,
  readSwap: notHere,
  depositQuote: () => undefined,
  buybackPayers: [],
});
const rips = (await routes.record(arg("app"))).filter((r) => r.openedAt >= from && r.openedAt < to);
store.close();
purchases.close();

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(rips, null, 2));
  process.exit(0);
}
const usdc = (units: string) => formatExact(BigInt(units));
console.log(`${NETWORK}: ${rips.length} paid checkout rips from ${new Date(from).toISOString()} to ${new Date(to).toISOString()}`);
for (const r of rips)
  console.log(
    `  ${new Date(r.openedAt).toISOString()}  ${r.app}  ${r.session}  ${r.pack}  paid ${usdc(r.price)}  ` +
      `Pack Fee ${usdc(r.packFee)} (${r.packFeeBps / 100}%)  share ${usdc(r.share)}  ${r.state}  ${r.paymentSignature ?? ""}`,
  );
const byApp = new Map<string, { rips: number; share: bigint }>();
for (const r of rips) {
  const t = byApp.get(r.app) ?? { rips: 0, share: 0n };
  byApp.set(r.app, { rips: t.rips + 1, share: t.share + BigInt(r.share) });
}
console.log("Owed to each app:");
if (byApp.size === 0) console.log("  nothing");
for (const [app, t] of byApp) console.log(`  ${app}: ${t.rips} rips, ${formatExact(t.share)}`);
