// Referral payouts (ticket 43): each code's rips and borrows that completed in a period, from the referral file. The server
// credits them as they complete (its referral lane, every two minutes); this only reads. The rev-share rate is not set here:
// this gives the volume it applies to.
//
//   REFERRAL_DB_FILE=<file> [NEXT_PUBLIC_NETWORK=mainnet] pnpm exec tsx scripts/referrals-report.ts \
//     [--from 2026-12-01] [--to 2027-01-01]
import { NETWORK, type Network } from "../src/lib/config";
import { formatExact } from "../src/lib/money";
import { openReferralStore, type ReferralStatus } from "../src/server/referrals/store";
import { referralTotals } from "../src/server/referrals/totals";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const file = process.env.REFERRAL_DB_FILE;
if (!file) {
  console.error("Set REFERRAL_DB_FILE.");
  process.exit(1);
}
const from = arg("from") ? Date.parse(arg("from") as string) : 0;
const to = arg("to") ? Date.parse(arg("to") as string) : Date.now();
if (Number.isNaN(from) || Number.isNaN(to)) {
  console.error("--from and --to take dates such as 2026-12-01.");
  process.exit(1);
}

const store = openReferralStore({ file, network: NETWORK as Network });
const all = store.list();
const count = (status: ReferralStatus) => all.filter((r) => r.status === status).length;
console.log(`${NETWORK}: ${count("credited")} credited, ${count("pending")} pending, ${count("void")} dropped.`);
console.log(`Completed from ${new Date(from).toISOString()} to ${new Date(to).toISOString()}:`);
const totals = referralTotals(all, { from, to });
if (totals.length === 0) console.log("  nothing");
for (const t of totals)
  console.log(
    `  ${t.code}: ${t.rips} rips, ${formatExact(t.ripVolume)} paid for packs; ${t.borrows} borrows, ` +
      `${formatExact(t.borrowed)} borrowed, ${formatExact(t.fees)} in borrow fees (assessed)`,
  );
store.close();
