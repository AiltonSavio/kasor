import { readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const dir = process.env.DEPLOY_DIR;
const settings = parseEnv(readFileSync(`${dir}/settings`, "utf8"));
const expected = process.env.SITE === "beta" ? "devnet" : "mainnet";
if (!settings.RPC_UPSTREAM_URL || settings.NEXT_PUBLIC_SITE_URL !== (expected === "devnet" ? "https://beta.kasor.app" : "https://kasor.app") ||
    settings.NEXT_PUBLIC_NETWORK !== expected) throw Error("Missing or mismatched Worker inputs");
const lines = [];

for (const [name,value] of Object.entries(settings)) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name) || /(_FILE|_DIR)$/.test(name) ||
    /^(PATH|HOME|NODE_OPTIONS|BASH_ENV|CLOUDFLARE_.*|WRANGLER_.*|GITHUB_.*|LD_.*|KASOR_HOST)$/.test(name) ||
    // The community bots' settings are the origin's alone (ORIGIN_BOTS).
    /^(TELEGRAM|DISCORD)_BOT(_TOKEN)?$/.test(name) ||
    /[\r\n]/.test(value)) throw Error("Unsupported Worker setting");
  if (process.env.GITHUB_ACTIONS && value && !name.startsWith("NEXT_PUBLIC_"))
    console.log(`::add-mask::${value.replaceAll("%","%25")}`);
  const line = `${name}='${value.replaceAll("'", "'\\''")}'`;
  lines.push(line);

}
writeFileSync(`${dir}/worker`,lines.join("\n")+"\n",{mode:0o600,flag:"wx"});
