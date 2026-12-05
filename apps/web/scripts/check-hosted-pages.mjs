// Opens every Pack page and a Card page of a running Kasor over and over, and fails on any answer the server could
// not give (a 5xx, such as Cloudflare's error 1102 when the Worker goes over its CPU time, or no answer at all).
//   BASE_URL=https://<hosted> CARDS=<Card address>[,<Card address>] node scripts/check-hosted-pages.mjs
//   LOADS=200 MINUTES=10   the defaults: 200 page loads spread over ten minutes
// A load is the page itself and reads its first screen makes: the pack list, the Pack's cards and Split prices; for a
// Card, a chain read through the RPC route (the way its Loan is read and a Repay is sent), its picture and its details. Each failure is printed as one JSON line with
// Cloudflare's Ray ID, which finds the request in the Worker's logs.
import { pathToFileURL } from "node:url";

const readsOfPack = (code) => [
  `/packs/${code}`,
  "/api/packs",
  `/api/packs/${encodeURIComponent(code)}?view=cards`,
  `/api/split/prices?machine=${encodeURIComponent(code)}`,
];
/** A chain read through the site's RPC route, which the Card's Loan and a Repay go through. */
const cardAccount = (card) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "getAccountInfo",
  params: [card, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }],
});
const readsOfCard = (card) => [
  `/cards/${card}`,
  { path: "/api/rpc", post: cardAccount(card) },
  `/api/cards/${card}/picture`,
  `/api/cards/${card}/data`,
];
const LIST_TRIES = 10;

export async function checkPages({
  base,
  cards,
  loads,
  everyMs,
  fetch = globalThis.fetch,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  now = Date.now,
  log = () => undefined,
}) {
  const failures = [];
  let requests = 0;
  const fail = (failure) => {
    failures.push(failure);
    log(failure);
    return undefined;
  };
  const ask = async (load, read) => {
    const { path, post } = typeof read === "string" ? { path: read } : read;
    requests += 1;
    try {
      const res = await fetch(`${base}${path}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
        ...(post
          ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(post) }
          : {}),
      });
      const body = await res.text();
      if (res.status < 500) return { status: res.status, body };
      const ray = res.headers.get("cf-ray") ?? undefined;
      return fail({ load, path, status: res.status, ray, error: /error code: (\d+)/.exec(body)?.[1] });
    } catch (e) {
      return fail({ load, path, status: 0, ray: undefined, error: e instanceof Error ? e.message : String(e) });
    }
  };
  const packCodes = (answer) => {
    try {
      return JSON.parse(answer.body).packs.map((p) => p.code);
    } catch {
      return fail({ load: 0, path: "/api/packs", status: answer.status, ray: undefined, error: "no pack list" });
    }
  };

  let codes;
  for (let i = 0; i < LIST_TRIES && !codes; i++) {
    const answer = await ask(0, "/api/packs");
    codes = answer && packCodes(answer);
    if (!codes) await sleep(Math.min(everyMs, 3000));
  }
  if (!codes) return { loads: 0, requests, failures };
  const pages = [...codes.map(readsOfPack), ...cards.map(readsOfCard)];
  if (pages.length === 0) throw new Error("no Pack and no Card to open");

  const started = now();
  for (let load = 1; load <= loads; load++) {
    if (load > 1) await sleep(Math.max(0, started + (load - 1) * everyMs - now()));
    for (const read of pages[(load - 1) % pages.length]) await ask(load, read);
  }
  return { loads, requests, failures };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const base = process.env.BASE_URL?.replace(/\/$/, "");
  const cards = (process.env.CARDS ?? "").split(",").filter(Boolean);
  if (!base || cards.length === 0) {
    console.error("set BASE_URL to the site's address and CARDS to a Card's address");
    process.exit(2);
  }
  const loads = Number(process.env.LOADS ?? 200);
  const minutes = Number(process.env.MINUTES ?? 10);
  const began = Date.now();
  const result = await checkPages({
    base,
    cards,
    loads,
    everyMs: (minutes * 60_000) / loads,
    log: (failure) => console.log(JSON.stringify({ at: new Date().toISOString(), ...failure })),
  });
  const took = Math.round((Date.now() - began) / 1000);
  const ok = result.failures.length === 0;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${result.loads} loads (${result.requests} requests) of ${base} in ${took} s: ${result.failures.length} failed`,
  );
  process.exit(ok ? 0 : 1);
}
