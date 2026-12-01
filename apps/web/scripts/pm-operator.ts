// Daily market operator. Run in apps/web with PM_CREATOR_KEY_FILE set (see README, "Daily operator workflow"):
//   pnpm exec tsx scripts/pm-operator.ts devnet create volume 2026-12-05 250000 [--seed 25]
//   pnpm exec tsx scripts/pm-operator.ts devnet create count 2026-12-05 3000
//   pnpm exec tsx scripts/pm-operator.ts devnet create sol 2026-12-06T16:00Z [--strike 142.35]
//   pnpm exec tsx scripts/pm-operator.ts devnet resolve MARKET [--manual yes|no]
//   pnpm exec tsx scripts/pm-operator.ts devnet resolve-due
import { createRequire } from "node:module";
import { PublicKey } from "@solana/web3.js";
import { creatorMarkets, nowSeconds, readMarket } from "../src/lib/pm/client";
import type { Network } from "../src/lib/pm/market";
import { planCreate, planResolve } from "../src/lib/pm/operate";
import { buildTitle, PYTH_SOL_USD, type Template } from "../src/lib/pm/rules";
import { HERMES, type Resolution, type Rpc, resolveTemplate } from "../src/lib/pm/sources";

const { connectOperator, createMarket } = createRequire(import.meta.url)("./pm-market.cjs");
type Operator = Awaited<ReturnType<typeof connectOperator>>;

const USAGE = `Usage: pm-operator.ts devnet|mainnet
  create volume DAY USD | count DAY PACKS | sol YYYY-MM-DDTHH:MMZ [--strike USD] [--seed 25|50] [--qa-minutes 12]
  resolve MARKET [--manual yes|no]
  resolve-due`;

function flag(args: string[], name: string) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  if (value === undefined) throw new Error(`${name} needs a value.`);
  return value;
}

/** A Solana JSON-RPC call for reading pack activity. Retries the public endpoint's rate limit. */
function rpcAt(url: string): Rpc {
  return async (method, params) => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (res.ok) {
        const body = (await res.json()) as { result?: unknown; error?: { message: string } };
        if (body.error) throw new Error(`${method}: ${body.error.message}`);
        return body.result;
      }
      if (res.status !== 429 && res.status < 500) throw new Error(`${method}: HTTP ${res.status}`);
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    throw new Error(`${method}: the data RPC kept refusing. Set PM_DATA_RPC_URL to a dedicated endpoint.`);
  };
}
const dataRpc = (network: Network) =>
  rpcAt(process.env.PM_DATA_RPC_URL ?? `https://api.${network === "mainnet" ? "mainnet-beta" : "devnet"}.solana.com`);

async function latestSolCents(): Promise<number> {
  const key = process.env.PYTH_API_KEY;
  if (!key) throw new Error("Pass --strike, or set PYTH_API_KEY so the strike can be today's price.");
  const res = await fetch(`${HERMES}/v2/updates/price/latest?ids[]=${PYTH_SOL_USD}&parsed=true`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`Pyth Hermes answered ${res.status}.`);
  const { price, expo } = ((await res.json()) as { parsed: { price: { price: string; expo: number } }[] }).parsed[0].price;
  return Math.round(Number(price) * 10 ** expo * 100);
}

async function create(op: Operator, args: string[]) {
  const seed = Number(flag(args, "--seed") ?? 25);
  const strike = flag(args, "--strike");
  const qa = flag(args, "--qa-minutes");
  if (qa !== undefined && op.network !== "devnet") throw new Error("A QA market is for devnet only.");
  const [kind, a, b] = args;
  let template: Template;
  if (kind === "volume" || kind === "count") template = { kind, day: a, threshold: Number(b) };
  else if (kind === "sol") {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})Z$/.exec(a ?? "");
    if (!m) throw new Error("Give the time as YYYY-MM-DDTHH:MMZ.");
    template = {
      kind,
      at: Date.parse(`${m[1]}T${m[2]}:${m[3]}:00Z`) / 1000,
      strike: strike === undefined ? await latestSolCents() : Math.round(Number(strike) * 100),
    };
  } else throw new Error(USAGE);
  const plan = planCreate(template, nowSeconds(), qa === undefined ? {} : { qaMinutes: Number(qa) });
  console.error(`Opening "${plan.title}" for ${(plan.durationSecs / 3600).toFixed(2)} h with ${seed} USDC.`);
  const result = await createMarket(op, { ...plan, seed, minSecs: qa === undefined ? undefined : 600 });
  console.log(JSON.stringify({ network: op.network, action: "create", title: plan.title, ...result }));
}

async function chainNow(op: Operator): Promise<number> {
  const time = await op.conn.getBlockTime(await op.conn.getSlot("confirmed"));
  return time ?? nowSeconds();
}

/** Settle one market from its data. Returns false when it was left alone. */
async function resolveOne(op: Operator, address: string, manual?: string): Promise<boolean> {
  const market = new PublicKey(address);
  const raw = await op.client.fetchMarket(market);
  if (!raw || !raw.authority.equals(op.key.publicKey) || !op.mint.equals(raw.collateralMint))
    throw new Error(`${address}: wrong market creator or currency.`);
  const m = readMarket(market, raw);
  const now = await chainNow(op);
  const plan = planResolve(m, now);
  if (plan.action === "skip" || plan.action === "wait" || plan.action === "refuse" || (plan.action === "manual" && !manual)) {
    console.error(`${address} "${m.title}": ${plan.action}, ${plan.reason}`);
    if (plan.action === "refuse") throw new Error(`${address}: ${plan.reason}`);
    if (plan.action === "wait" && manual) throw new Error(`${address}: it has not closed, so it cannot be settled.`);
    return false;
  }
  if (manual && !["yes", "no"].includes(manual)) throw new Error("--manual is yes or no.");
  if (manual && now < m.end) throw new Error(`${address}: it has not closed, so it cannot be settled.`);
  let resolution: Resolution;
  if (manual) resolution = { answer: manual as "yes" | "no", lines: ["MANUAL answer given by the operator; no data checked."] };
  else {
    if (plan.action !== "resolve") throw new Error("unreachable");
    resolution = await resolveTemplate(plan.template, op.network, {
      rpc: dataRpc(op.network),
      fetch,
      pythKey: process.env.PYTH_API_KEY,
    });
  }
  console.error(`${address} "${m.title}"\n  ${resolution.lines.join("\n  ")}\n  => ${resolution.answer.toUpperCase()}`);
  const signature = await op.client.send.resolveMarket(market, resolution.answer);
  console.log(JSON.stringify({ network: op.network, action: "resolve", market: address, title: m.title, answer: resolution.answer, evidence: resolution.lines, signature }));
  return true;
}

async function resolveDue(op: Operator) {
  const rows = await creatorMarkets(op.client, op.key.publicKey.toBase58());
  const failures: string[] = [];
  for (const { publicKey } of rows) {
    try {
      await resolveOne(op, publicKey.toBase58());
    } catch (e) {
      failures.push(`${publicKey.toBase58()}: ${(e as Error).message}`);
      console.error(`FAILED ${failures.at(-1)}`);
    }
  }
  if (failures.length) throw new Error(`${failures.length} market(s) could not be settled.`);
}

async function main() {
  const [network, action, ...args] = process.argv.slice(2);
  if (!action) throw new Error(USAGE);
  const op = await connectOperator(network);
  if (action === "create") await create(op, args);
  else if (action === "resolve") {
    const manual = flag(args, "--manual");
    if (args.length !== 1) throw new Error(USAGE);
    await resolveOne(op, args[0], manual);
  } else if (action === "resolve-due") await resolveDue(op);
  else throw new Error(USAGE);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
