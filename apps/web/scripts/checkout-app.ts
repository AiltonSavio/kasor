// Registers an app for the pack checkout, or gives a registered one a new server key. The entry is a JSON file with id,
// name, returnUrls, theme {accent, background, text}, packs, alwaysSell and, optionally, depositToken (a mint). The key is printed once, on stdout; the
// registry keeps only its hash. Point the server at the registry with CHECKOUT_APPS_FILE.
//   pnpm --filter @kasor/web exec tsx scripts/checkout-app.ts <registry file> <entry file>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type CheckoutApp, registerApp } from "../src/server/checkout/apps";

const [registryFile, entryFile] = process.argv.slice(2);
if (!registryFile || !entryFile) {
  console.error("usage: checkout-app.ts <registry file> <entry file>");
  process.exit(2);
}
const registry = existsSync(registryFile)
  ? (JSON.parse(readFileSync(registryFile, "utf8")) as unknown[])
  : [];
const entry = JSON.parse(readFileSync(entryFile, "utf8")) as Omit<CheckoutApp, "keyHash">;
const { registry: next, key } = registerApp(registry, entry);
writeFileSync(registryFile, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
console.error(`Registered ${entry.id} in ${registryFile}. Its server key, shown only now:`);
console.log(key);
