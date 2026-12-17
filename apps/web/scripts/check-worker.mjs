// @ts-check
// Checks a running Kasor Worker: a local preview (`scripts/cloudflare.sh <network> preview`) or the hosted one.
//   BASE_URL=http://127.0.0.1:8799 PACKS=none node scripts/check-worker.mjs   a local preview, which sells no packs
//   BASE_URL=https://<hosted> node scripts/check-worker.mjs                   every check; the drip funds one new wallet
//   BASE_URL=... DRIP_WALLET=<address the drip funded before> node scripts/check-worker.mjs
//   BASE_URL=... LIMIT=already-full node scripts/check-worker.mjs           after a restart: the limit must still refuse
// With DRIP_WALLET the wallet must be refused as already funded, which is how a restart or a redeploy is shown to keep
// the record. The country blocks are held by test/country.test.ts and test/worker-entry.test.ts: a request cannot choose
// the country Cloudflare sees it from.
import { networkHides } from "../src/lib/hidden.ts";
import { reporter, requireBaseUrl } from "./cdp.mjs";

if (!process.env.BASE_URL) {
  console.error("set BASE_URL to the Worker's address");
  process.exit(2);
}
const base = requireBaseUrl(process.env.BASE_URL).replace(/\/$/, "");

const results = reporter("inline");
const check = results.check;
/**
 * @param {string} path
 * @param {unknown} body
 */
const post = (path, body) =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const home = await fetch(`${base}/`);
const network = home.headers.get("x-kasor-network");
check(
  home.status === 200 && (await home.text()).includes("<h1"),
  "the first screen is served",
  `status ${home.status}`,
);
check(network === "devnet" || network === "mainnet", "the Worker names its network", String(network));
// Every check after this one depends on the network.
if (network !== "devnet" && network !== "mainnet") process.exit(1);

const noDrip = (await post("/api/drip", { wallet: "" })).status === 404;
check(
  noDrip === (network === "mainnet"),
  "the build is of the network the Worker names",
  noDrip ? "no drip in the build" : "the build has the drip",
);

// Where Borrow is hidden (mainnet) the Attestor's routes answer 404, and its key and limit are not checked.
const borrow = !networkHides(network, "borrow");
const attestor = await fetch(`${base}/api/attest/capabilities`);
if (borrow) {
  const capabilities = await attestor.json();
  check(capabilities.borrowing === true, "the Attestor has its key", JSON.stringify(capabilities));
} else
  check(attestor.status === 404, "the Attestor is off where Borrow is hidden", `status ${attestor.status}`);

// Packs are sold by the Node server behind the Worker. PACKS=none says this Worker has none (a local preview).
const packs = await fetch(`${base}/api/purchases?wallet=11111111111111111111111111111111&network=${network}`);
const packsCode = packs.ok ? "" : ((await packs.json().catch(() => ({}))).code ?? "");
if (process.env.PACKS === "none")
  console.log(`NOTE  the Purchases route answers ${packs.status} ${packsCode}`);
else
  check(
    packs.ok,
    "the server that sells packs answers through the Worker",
    `status ${packs.status} ${packsCode}`,
  );

if (network === "devnet") {
  let wallet = process.env.DRIP_WALLET;
  if (!wallet) {
    const { generateKeyPairSigner } = await import("@solana/kit");
    wallet = (await generateKeyPairSigner()).address;
    const first = await post("/api/drip", { wallet });
    const body = await first.json();
    check(
      first.status === 200 && body.status === "dripped",
      `the drip funds a new wallet ${wallet}`,
      body.signature ?? body.message,
    );
  }
  const again = await post("/api/drip", { wallet });
  check(again.status === 409, `the drip remembers ${wallet}`, `status ${again.status}`);
}

// The Worker reads each Card's record from Collector Crypt. When that read fails the answer is an empty
// list of facts, so a deploy that cannot read a known devnet Card must fail here. KNOWN_CARD names another Card.
if (network === "devnet") {
  const card = process.env.KNOWN_CARD ?? "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z";
  const body = await (await fetch(`${base}/api/cards/${card}/data`)).json().catch(() => ({}));
  const labels = (body.facts ?? []).map(/** @param {{label:string}} f */ (f) => f.label);
  check(
    labels.includes("Year") && labels.includes("Grade"),
    "the Worker reads a known devnet Card's record",
    `facts: ${labels.join(", ") || "none"}`,
  );
}

// The Attestor's limit is 20 a minute for one address, counted before the request is read.
const ask = () => post("/api/attest/preflight", {});
if (borrow && process.env.LIMIT === "already-full") {
  const first = await ask();
  check(
    first.status === 429,
    "the Attestor's limit is still full after the restart",
    `status ${first.status}`,
  );
} else if (borrow) {
  const statuses = [];
  for (let i = 0; i < 21; i++) statuses.push((await ask()).status);
  const refusedAt = statuses.indexOf(429);
  check(
    refusedAt > 0 && refusedAt <= 20 && statuses.at(-1) === 429,
    "the Attestor's limit refuses the request past 20 in a minute",
    `first refusal at request ${refusedAt + 1}`,
  );
}

process.exit(results.failed === 0 ? 0 : 1);
