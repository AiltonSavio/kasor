// Fails when a client chunk carries the RPC provider's key. Run after a production `next build` made with RPC_UPSTREAM_URL set:
//
//   RPC_UPSTREAM_URL=<the value the build used> node scripts/check-client-secrets.mjs [.next/static]
//
// A chunk fails if it holds the text `api-key`, the variable's name, or the value itself (the whole URL, and the part after
// `api-key=`). The value is never printed.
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

/** The texts a client chunk must not hold: [what, text] pairs. `upstream` is the value of RPC_UPSTREAM_URL, if known. */
export function forbidden(upstream) {
  const list = [
    ["the text api-key", "api-key"],
    ["the name RPC_UPSTREAM_URL", "RPC_UPSTREAM_URL"],
  ];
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
export function findSecrets(dir, upstream) {
  const found = [];
  for (const file of chunks(dir)) {
    const source = readFileSync(file, "utf8");
    for (const [what, text] of forbidden(upstream)) if (source.includes(text)) found.push({ what, file });
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? ".next/static";
  const upstream = process.env.RPC_UPSTREAM_URL;
  if (!upstream) console.warn("WARN  RPC_UPSTREAM_URL is not set: only `api-key` and the variable's name are checked");
  const found = findSecrets(dir, upstream);
  if (found.length === 0) {
    console.log(`PASS  no RPC key under ${dir}`);
  } else {
    for (const f of found) console.error(`FAIL  ${f.what} in ${f.file}`);
    process.exit(1);
  }
}
