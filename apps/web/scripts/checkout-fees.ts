// The fee record of the pack checkout: every paid rip through an app's checkout, with its pack, Kasor's Pack Fee and the
// app's share (half of it), and each app's total; then every paid, delivered pack reserved from a published token page,
// with its owner's share (half the Pack Fee) by owner and page. Shares are paid from the operator board (scripts/operator-board.ts). It asks the running server, which
// alone can read the purchase records, with the key that server was given as CHECKOUT_RECORD_KEY.
//   KASOR_URL=http://localhost:<the server's port> CHECKOUT_RECORD_KEY=<key> \
//     pnpm exec tsx scripts/checkout-fees.ts [--app <id>] [--owner <wallet>] [--from 2026-12-01] [--to 2027-01-01] [--json]
import { formatExact } from "../src/lib/money";
import type { OwnerRipRecord, RipRecord } from "../src/server/checkout/routes";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const { KASOR_URL, CHECKOUT_RECORD_KEY } = process.env;
if (!KASOR_URL || !CHECKOUT_RECORD_KEY) {
  console.error("Set KASOR_URL (the running server) and CHECKOUT_RECORD_KEY.");
  process.exit(1);
}
const query = new URLSearchParams();
for (const name of ["app", "owner", "from", "to"]) {
  const value = arg(name);
  if (value) query.set(name, value);
}
const res = await fetch(`${KASOR_URL}/api/internal/checkout-rips?${query}`, {
  headers: { authorization: `Bearer ${CHECKOUT_RECORD_KEY}` },
});
const body = (await res.json().catch(() => ({}))) as {
  rips?: RipRecord[];
  owed?: Record<string, { rips: number; share: string }>;
  ownerRips?: OwnerRipRecord[];
  owedOwners?: Record<
    string,
    { rips: number; share: string; pages: Record<string, { rips: number; share: string }> }
  >;
  error?: string;
};
if (!res.ok || !body.rips || !body.owed) {
  console.error(`The server answered ${res.status}: ${body.error ?? "no record"}`);
  process.exit(1);
}
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(body, null, 2));
  process.exit(0);
}
const usdc = (units: string) => formatExact(BigInt(units));
console.log(
  `${body.rips.length} paid checkout rip${body.rips.length === 1 ? "" : "s"}${query.size ? ` (${query})` : ""}`,
);
for (const r of body.rips)
  console.log(
    `  ${new Date(r.openedAt).toISOString()}  ${r.app}  ${r.session}  ${r.pack}  paid ${usdc(r.price)}  ` +
      `Pack Fee ${usdc(r.packFee)} (${r.packFeeBps / 100}%)  share ${usdc(r.share)}  ${r.state}  ${r.paymentSignature ?? ""}`,
  );
console.log("Owed to each app:");
const owed = Object.entries(body.owed);
if (owed.length === 0) console.log("  nothing");
for (const [app, t] of owed)
  console.log(`  ${app}: ${t.rips} rip${t.rips === 1 ? "" : "s"}, ${usdc(t.share)}`);
const ownerRips = body.ownerRips ?? [];
console.log(`${ownerRips.length} paid rip${ownerRips.length === 1 ? "" : "s"} from token pages`);
for (const r of ownerRips)
  console.log(
    `  ${new Date(r.reservedAt).toISOString()}  ${r.owner}  page ${r.page}  ${r.pack}  paid ${usdc(r.price)}  ` +
      `Pack Fee ${usdc(r.packFee)} (${r.packFeeBps / 100}%)  share ${usdc(r.share)}  ${r.saleSignature ? "sold" : "not sold"}  ${r.paymentSignature ?? ""}`,
  );
console.log("Owed to each page's owner:");
const owners = Object.entries(body.owedOwners ?? {});
if (owners.length === 0) console.log("  nothing");
for (const [owner, t] of owners) {
  console.log(`  ${owner}: ${t.rips} rip${t.rips === 1 ? "" : "s"}, ${usdc(t.share)}`);
  for (const [page, of] of Object.entries(t.pages))
    console.log(`    page ${page}: ${of.rips}, ${usdc(of.share)}`);
}
