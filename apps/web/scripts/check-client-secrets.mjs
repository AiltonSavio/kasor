// Fails when a client chunk carries the RPC provider's key or a CoinGecko key. Run after a production `next build` made with
// the server's settings:
//
//   RPC_UPSTREAM_URL=<value> COINGECKO_PRO_API_KEY=<value> COINGECKO_DEMO_API_KEY=<value> \
//     node scripts/check-client-secrets.mjs [.next/static]
//
// A chunk fails if it holds the text `api-key` (CoinGecko's headers `x-cg-pro-api-key` and `x-cg-demo-api-key` contain it),
// a variable's name, or a value itself (the whole RPC URL, the part after `api-key=`, each CoinGecko key). No value is ever
// printed.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

function* chunks(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* chunks(path);
    else if (/\.(js|css|map|html|json)$/.test(name)) yield path;
  }
}

/**
 * The texts a client chunk must not hold: [what, text] pairs. `upstream` is the value of RPC_UPSTREAM_URL and `coingeckoKeys`
 * the values of the CoinGecko keys, when known.
 */
export function forbidden(upstream, coingeckoKeys = []) {
  const list = [
    ["the text api-key", "api-key"],
    ["the name RPC_UPSTREAM_URL", "RPC_UPSTREAM_URL"],
    ["the name COINGECKO_PRO_API_KEY", "COINGECKO_PRO_API_KEY"],
    ["the name COINGECKO_DEMO_API_KEY", "COINGECKO_DEMO_API_KEY"],
  ];
  for (const key of coingeckoKeys) if (key) list.push(["a CoinGecko key", key]);
  if (upstream) {
    list.push(["the upstream URL", upstream]);
    const key = upstream.match(/api-key=([^&#]+)/)?.[1];
    if (key) list.push(["the upstream's key", key]);
    try {
      const host = new URL(upstream).host;
      if (host) list.push(["the upstream's host", host]);
    } catch {}
  }
  return list;
}

/** Every forbidden text found under `dir`, with the file it was found in. */
export function findSecrets(dir, upstream, coingeckoKeys = []) {
  const found = [];
  for (const file of chunks(dir)) {
    const source = readFileSync(file, "utf8");
    for (const [what, text] of forbidden(upstream, coingeckoKeys))
      if (source.includes(text)) found.push({ what, file });
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? ".next/static";
  const upstream = process.env.RPC_UPSTREAM_URL;
  if (!upstream) console.warn("WARN  RPC_UPSTREAM_URL is not set: only `api-key` and the variable's name are checked");
  const coingeckoKeys = [process.env.COINGECKO_PRO_API_KEY, process.env.COINGECKO_DEMO_API_KEY].filter(Boolean);
  if (coingeckoKeys.length === 0)
    console.warn("WARN  no COINGECKO_*_API_KEY is set: only their names and the header names are checked");
  const found = findSecrets(dir, upstream, coingeckoKeys);
  if (found.length === 0) {
    console.log(`PASS  no RPC or CoinGecko key under ${dir}`);
  } else {
    for (const f of found) console.error(`FAIL  ${f.what} in ${f.file}`);
    process.exit(1);
  }
}
