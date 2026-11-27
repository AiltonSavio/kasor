// Fails when a mainnet bundle ships the demo wallet's code. Run after a mainnet `next` production build:
//
//   node scripts/check-mainnet-bundle.mjs [.next/static]
//
// The demo wallet is the only code that uses its storage key for anything but deleting it, so the marker is the key written
// anywhere except as the argument of `removeItem(`: a `getItem("..."`, a `setItem("..."` or `let n="card-margin:demo-wallet"`
// (the minifier keeps the key in a variable when the wallet's own code is in the bundle). A search for the bare key reports a
// harmless chunk on every build, because `forgetDemoWallet` is compiled into all of them, and a check that cries wolf is
// ignored. The words "Demo wallet" and the path "/api/drip" are not markers either: other code compares a wallet's name with
// the first, and the second sits in an unreferenced chunk of the drip's client on a mainnet build (its server route answers
// 404 there).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const MARKERS = [
  {
    pattern: /(?<!removeItem\()["'`]card-margin:demo-wallet["'`]/,
    what: "the demo wallet's key used for more than deleting it",
  },
];

function* chunks(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* chunks(path);
    else if (name.endsWith(".js")) yield path;
  }
}

/** Every marker found in the .js files under `dir`, with the file it was found in. */
export function findMarkers(dir) {
  const found = [];
  for (const file of chunks(dir)) {
    const source = readFileSync(file, "utf8");
    for (const marker of MARKERS) if (marker.pattern.test(source)) found.push({ ...marker, file });
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? ".next/static";
  const found = findMarkers(dir);
  if (found.length === 0) {
    console.log(`PASS  no demo wallet code under ${dir}`);
  } else {
    for (const f of found) console.error(`FAIL  ${f.what} (${f.pattern}) in ${f.file}`);
    process.exit(1);
  }
}
