// Referral payouts (ticket 43): credits what completed since the last run (Cards delivered, Draws finalized), then prints each
// code's rips and borrows that completed in the period. The rev-share rate is not set here: this gives the volume it applies to.
//
//   REFERRAL_DB_FILE=<file> PURCHASE_DB_FILE=<file> [RPC_UPSTREAM_URL=<url>] [NEXT_PUBLIC_NETWORK=mainnet] \
//     pnpm exec tsx scripts/referrals-report.ts [--from 2026-12-01] [--to 2027-01-01]
//
// Run it on the server that holds both files. It writes only the referral file.
import { NETWORK, type Network, serverRpcUrl } from "../src/lib/config";
import { formatExact } from "../src/lib/money";
import { chainReaders, purchaseReader } from "../src/server/referrals/live";
import { reconcileReferrals } from "../src/server/referrals/reconcile";
import { openReferralStore } from "../src/server/referrals/store";
import { referralTotals } from "../src/server/referrals/totals";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const referralFile = process.env.REFERRAL_DB_FILE;
const purchaseFile = process.env.PURCHASE_DB_FILE;
if (!referralFile || !purchaseFile) {
  console.error("Set REFERRAL_DB_FILE and PURCHASE_DB_FILE.");
  process.exit(1);
}
const from = arg("from") ? Date.parse(arg("from") as string) : 0;
const to = arg("to") ? Date.parse(arg("to") as string) : Date.now();
if (Number.isNaN(from) || Number.isNaN(to)) {
  console.error("--from and --to take dates such as 2026-12-01.");
  process.exit(1);
}

const store = openReferralStore({ file: referralFile, network: NETWORK as Network });
const outcome = await reconcileReferrals({
  store,
  readPurchases: purchaseReader(purchaseFile),
  ...chainReaders(serverRpcUrl()),
});
console.log(`${NETWORK}: ${outcome.credited} newly credited, ${outcome.dropped} dropped, ${store.pending().length} pending.`);
console.log(`Completed from ${new Date(from).toISOString()} to ${new Date(to).toISOString()}:`);
const totals = referralTotals(store.list(), { from, to });
if (totals.length === 0) console.log("  nothing");
for (const t of totals)
  console.log(
    `  ${t.code}: ${t.rips} rips, ${formatExact(t.ripVolume)} paid for packs; ${t.borrows} borrows, ` +
      `${formatExact(t.borrowed)} borrowed, ${formatExact(t.fees)} in Draw fees (assessed)`,
  );
store.close();
