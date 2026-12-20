// @ts-check
// The Worker's settings come from the same settings file a Node server is started with. Run through
// `scripts/cloudflare.sh`, which sources the file first:
//   node scripts/cloudflare-settings.mjs put <devnet|beta|mainnet> <settings file>    every setting becomes a Worker secret
//   node scripts/cloudflare-settings.mjs dev-vars <devnet|beta|mainnet> <settings file> <out file>   the same, for `wrangler dev`
//   node scripts/cloudflare-settings.mjs scan <devnet|beta|mainnet> <settings file> <dir>...   fails when a build holds one
// A `<NAME>_KEY_FILE` becomes the secret `<NAME>_KEY` holding the file's contents (a keypair's JSON, or for the vault's
// partner key its text). No value is ever printed.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** @type {Record<string,string>} */
const KEY_FILES = { ATTESTOR_KEY_FILE: "ATTESTOR_KEY", DRIP_FUNDER_KEY_FILE: "DRIP_FUNDER_KEY" };
/**
 * Key files that hold text, not a keypair: the secret is the file's text without surrounding white space.
 * @type {Record<string,string>}
 */
const TEXT_KEY_FILES = { CC_PARTNER_KEY_FILE: "CC_PARTNER_KEY" };
/** Read only by the Node server that owns the Purchases, the referrals and the Pack Split lane. */
const NODE_ONLY = /^(PURCHASE_DB_FILE|REFERRAL_DB_FILE|DRIP_STATE_FILE|PACK_SPLIT_.*)$/;
/** The community bots' settings: the origin's alone (`ORIGIN_BOTS`), never a Worker's, and their tokens are searched for. */
const BOT_SETTINGS = /^(TELEGRAM|DISCORD)_BOT(_TOKEN)?$/;
/**
 * What a build is searched for: a key, or a URL that carries one (a query, a login or a path, as a provider's endpoint or
 * a webhook has). A bare host such as a public RPC endpoint is no secret and is in the libraries' own code.
 */
/**
 * @param {string} name
 * @param {string} value
 */
export function isSecret(name, value) {
  if (/(KEY|SECRET|TOKEN|PASSWORD)$/.test(name)) return true;
  if (!name.endsWith("_URL")) return false;
  try {
    const url = new URL(value);
    return url.search !== "" || url.username !== "" || url.pathname.length > 1;
  } catch {
    return true;
  }
}

/** @param {string} file */
export function settingNames(file) {
  /** @type {string[]} */
  const names = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const name = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/)?.[1];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** @param {string} path */
function keyJson(path) {
  let bytes;
  try {
    bytes = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  const isKey =
    Array.isArray(bytes) &&
    bytes.length === 64 &&
    bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255);
  if (!isKey) throw new Error(`${path} is not a JSON array of 64 bytes`);
  return JSON.stringify(bytes);
}

/** @param {string} path */
function keyText(path) {
  const text = readFileSync(path, "utf8").trim();
  if (!text) throw new Error(`${path} is empty`);
  return text;
}

/**
 * @param {string[]} names
 * @param {Record<string,string|undefined>} env
 * @param {string} network
 */
export function workerSecrets(names, env, network) {
  /** @type {Record<string,string>} */
  const secrets = {};
  /** @type {Record<string,string>} */
  const originOnly = {};
  const left = [];
  for (const name of names) {
    const value = env[name];
    if (value && BOT_SETTINGS.test(name) && isSecret(name, value)) originOnly[name] = value;
    if (!value || NODE_ONLY.test(name) || BOT_SETTINGS.test(name) || name.startsWith("NEXT_PUBLIC_"))
      left.push(name);
    else if (/^DRIP_FUNDER_KEY(_FILE)?$/.test(name) && network === "mainnet") left.push(name);
    else if (KEY_FILES[name]) secrets[KEY_FILES[name]] = keyJson(value);
    else if (TEXT_KEY_FILES[name]) secrets[TEXT_KEY_FILES[name]] = keyText(value);
    else secrets[name] = value;
  }
  return { secrets, left, originOnly };
}

/** @param {string} dir
@returns {Generator<string>} */
function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    // A link to a package that was not installed (an optional one) has no bytes to search.
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isDirectory()) yield* files(path);
    else yield path;
  }
}

/**
 * @param {string} name
 * @param {string} value
 */
function spellings(name, value) {
  if (!isSecret(name, value)) return [];
  if (!Object.values(KEY_FILES).includes(name)) return [value];
  const bytes = JSON.parse(value);
  const secretHalf = bytes.slice(0, 32);
  return [bytes.join(","), bytes.join(", "), secretHalf.join(","), secretHalf.join(", ")];
}

/**
 * @param {string[]} dirs
 * @param {Record<string,string>} secrets
 */
export function findValues(dirs, secrets) {
  const found = [];
  for (const dir of dirs) {
    for (const file of files(dir)) {
      const source = readFileSync(file, "latin1");
      for (const [name, value] of Object.entries(secrets))
        if (spellings(name, value).some((text) => source.includes(text))) found.push({ name, file });
    }
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, target, file, ...dirs] = process.argv.slice(2);
  const network = target === "beta" ? "devnet" : target;
  if (!["put", "scan", "dev-vars"].includes(command) || !["devnet", "mainnet"].includes(network) || !file) {
    console.error(
      "usage: cloudflare-settings.mjs put|scan|dev-vars <devnet|beta|mainnet> <settings file> [dir...|out file]",
    );
    process.exit(2);
  }
  const { secrets, left, originOnly } = workerSecrets(settingNames(file), process.env, network);
  const bots = Object.keys(originOnly);
  if (command !== "scan" && bots.length > 0) {
    console.error(
      `${bots.join(", ")} belongs to the origin (ORIGIN_BOTS) and never to a Worker: remove it from ${file}`,
    );
    process.exit(2);
  }
  if (command === "scan") {
    const searchedFor = { ...secrets, ...originOnly };
    const found = findValues(dirs, searchedFor);
    for (const f of found) console.error(`FAIL  the value of ${f.name} is in ${f.file}`);
    if (found.length > 0) process.exit(1);
    const searched = Object.keys(searchedFor).filter((name) => isSecret(name, searchedFor[name]));
    console.log(`PASS  no value of ${searched.join(", ")} under ${dirs.join(", ")}`);
  } else if (command === "dev-vars") {
    const lines = Object.entries(secrets).map(([name, value]) => `${name}='${value}'`);
    writeFileSync(dirs[0], `${lines.join("\n")}\n`, { mode: 0o600 });
    console.log(`wrote ${Object.keys(secrets).length} settings to ${dirs[0]}`);
  } else {
    const cli = process.env.WRANGLER_BIN;
    const args = ["secret", "bulk", "--env", target];
    const put = spawnSync(cli || "pnpm", cli ? args : ["exec", "wrangler", ...args], {
      input: JSON.stringify(secrets),
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (put.status !== 0) process.exit(put.status ?? 1);
    console.log(`set on the ${target} Worker: ${Object.keys(secrets).join(", ")}`);
    if (left.length > 0)
      console.log(`left out (unset, inlined by the build, or the Node server's): ${left.join(", ")}`);
  }
}
