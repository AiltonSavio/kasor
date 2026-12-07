// Daily market operator. Run in apps/web with PM_CREATOR_KEY_FILE set (see README, "Daily operator workflow"):
//   pnpm exec tsx scripts/pm-operator.ts devnet create volume 2026-12-05 250000 [--seed 25]
//   pnpm exec tsx scripts/pm-operator.ts devnet create count 2026-12-05 3000
//   pnpm exec tsx scripts/pm-operator.ts devnet resolve MARKET [--manual yes|no]
//   pnpm exec tsx scripts/pm-operator.ts devnet resolve-due
//   pnpm exec tsx scripts/pm-operator.ts devnet daily     (today's markets, from the recent days; a timer runs it)
import { createRequire } from "node:module";
import { PublicKey } from "@solana/web3.js";
import { creatorMarkets, nowSeconds, readMarket } from "../src/lib/pm/client";
import type { Network } from "../src/lib/pm/market";
import { planCreate, planDaily, planResolve } from "../src/lib/pm/operate";
import type { Template } from "../src/lib/pm/rules";
import { pacedRpc } from "../src/lib/pm/rpc";
import { packDays, type Resolution, resolveTemplate } from "../src/lib/pm/sources";
import { creatorFunds, keepFunded } from "../src/server/pm-funds";

const { connectOperator, createMarket } = createRequire(import.meta.url)("./pm-market.cjs");
type Operator = Awaited<ReturnType<typeof connectOperator>>;

const USAGE = `Usage: pm-operator.ts devnet|mainnet
  create volume DAY USD | count DAY PACKS [--seed 25|50] [--qa-minutes 12]
  resolve MARKET [--manual yes|no]
  resolve-due
  daily [--seed 25|50]`;
const HISTORY_DAYS = 7;

function flag(args: string[], name: string) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  if (value === undefined) throw new Error(`${name} needs a value.`);
  return value;
}

const dataRpc = (network: Network) =>
  pacedRpc(process.env.PM_DATA_RPC_URL ?? `https://api.${network === "mainnet" ? "mainnet-beta" : "devnet"}.solana.com`);

async function create(op: Operator, args: string[]) {
  const seed = Number(flag(args, "--seed") ?? 25);
  const qa = flag(args, "--qa-minutes");
  if (qa !== undefined && op.network !== "devnet") throw new Error("A QA market is for devnet only.");
  const [kind, a, b] = args;
  if (kind !== "volume" && kind !== "count") throw new Error(USAGE);
  await open(op, { kind, day: a, threshold: Number(b) }, seed, qa);
}

async function open(op: Operator, template: Template, seed: number, qa?: string) {
  const plan = planCreate(template, await chainNow(op), nowSeconds(), qa === undefined ? {} : { qaMinutes: Number(qa) });
  console.error(
    `Opening "${plan.title}" for ${(plan.durationSecs / 3600).toFixed(2)} h with ${seed} USDC; the list shows "${plan.short}" under ${plan.category}.`,
  );
  const { title, durationSecs, short, category } = plan;
  const result = await createMarket(op, { title, durationSecs, seed, minSecs: qa === undefined ? undefined : 600 });
  console.log(JSON.stringify({ network: op.network, action: "create", title, short, category, ...result }));
}

async function daily(op: Operator, args: string[]) {
  const seed = Number(flag(args, "--seed") ?? 25);
  const now = await chainNow(op);
  const today = new Date(now * 1000).toISOString().slice(0, 10);
  const yesterday = new Date((now - 86400) * 1000).toISOString().slice(0, 10);
  const rows = await creatorMarkets(op.client, op.key.publicKey.toBase58());
  const titles = rows.map(({ publicKey, account }) => readMarket(publicKey, account).title);
  const wanted = planDaily(now, titles, []);
  let history: Awaited<ReturnType<typeof packDays>> = [];
  if (wanted.creates.length)
    try {
      history = await packDays({ rpc: dataRpc(op.network) }, op.network, yesterday, HISTORY_DAYS);
    } catch (e) {
      console.error(`WARN the recent days could not be read (${(e as Error).message}); using the fixed thresholds.`);
    }
  const { creates, skips } = planDaily(now, titles, history);
  for (const reason of skips) console.error(`${today} skipped, ${reason}`);
  await keepFunded({ creator: op.key.publicKey.toBase58(), seed, log: console.error, ...creatorFunds(op) });
  const failures: string[] = [];
  for (const template of creates) {
    try {
      await open(op, template, seed);
    } catch (e) {
      failures.push(`${template.kind} ${template.day}: ${(e as Error).message}`);
      console.error(`DAILY FAILED ${failures.at(-1)}`);
    }
  }
  if (failures.length) throw new Error(`DAILY FAILED: ${failures.length} of ${creates.length} market(s) for ${today} were not created.`);
}

async function chainNow(op: Operator): Promise<number> {
  const time = await op.conn.getBlockTime(await op.conn.getSlot("finalized"));
  if (time === null) throw new Error("The chain gave no time for its latest finalized slot.");
  return time;
}

async function resolveOne(op: Operator, address: string, manual?: "yes" | "no"): Promise<boolean> {
  const market = new PublicKey(address);
  const raw = await op.client.fetchMarket(market);
  if (!raw || !raw.authority.equals(op.key.publicKey) || !op.mint.equals(raw.collateralMint))
    throw new Error(`${address}: wrong market creator or currency.`);
  const m = readMarket(market, raw);
  const plan = planResolve(m, await chainNow(op), manual);
  let resolution: Resolution;
  if (plan.action === "resolve")
    resolution = await resolveTemplate(plan.template, op.network, { rpc: dataRpc(op.network) });
  else if (plan.action === "resolve-manual")
    resolution = { answer: plan.answer, lines: ["MANUAL answer given by the operator; no data checked."] };
  else {
    console.error(`${address} "${m.title}": ${plan.action}, ${plan.reason}`);
    if (plan.action === "refuse") throw new Error(`${address}: ${plan.reason}`);
    if (plan.action === "wait" && manual) throw new Error(`${address}: it has not closed, so it cannot be resolved.`);
    return false;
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
  if (failures.length) throw new Error(`${failures.length} market(s) could not be resolved.`);
}

async function main() {
  const [network, action, ...args] = process.argv.slice(2);
  if (!action) throw new Error(USAGE);
  const op = await connectOperator(network);
  if (action === "create") await create(op, args);
  else if (action === "daily") await daily(op, args);
  else if (action === "resolve") {
    const manual = flag(args, "--manual");
    if (manual !== undefined && manual !== "yes" && manual !== "no") throw new Error("--manual is yes or no.");
    if (args.length !== 1) throw new Error(USAGE);
    await resolveOne(op, args[0], manual);
  } else if (action === "resolve-due") await resolveDue(op);
  else throw new Error(USAGE);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
