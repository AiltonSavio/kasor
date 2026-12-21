// What Mystery Pack Rooms and their invitations lead to, with every rate's numbers beside it. It asks the running
// server, which alone can read the weekly board's record, with the key that server was given as CHECKOUT_RECORD_KEY.
//   KASOR_URL=http://localhost:<the server's port> CHECKOUT_RECORD_KEY=<key> pnpm exec tsx scripts/rooms-report.ts [--json]
import { type Measures, reportLines } from "../src/lib/games/measures";

const { KASOR_URL, CHECKOUT_RECORD_KEY } = process.env;
if (!KASOR_URL || !CHECKOUT_RECORD_KEY) {
  console.error("Set KASOR_URL (the running server) and CHECKOUT_RECORD_KEY.");
  process.exit(1);
}
const res = await fetch(`${KASOR_URL}/api/internal/rooms`, {
  headers: { authorization: `Bearer ${CHECKOUT_RECORD_KEY}` },
});
const body = (await res.json().catch(() => ({}))) as {
  at?: number;
  real?: Measures;
  test?: Measures;
  error?: string;
};
if (!res.ok || !body.at || !body.real || !body.test) {
  console.error(`The server answered ${res.status}: ${body.error ?? "no record"}`);
  process.exit(1);
}
if (process.argv.includes("--json")) console.log(JSON.stringify(body, null, 2));
else {
  console.log(`Mystery Pack Rooms, ${new Date(body.at).toISOString()}`);
  console.log(["Players", ...reportLines(body.real)].join("\n  "));
  console.log(["Test traffic, counted apart", ...reportLines(body.test)].join("\n  "));
}
