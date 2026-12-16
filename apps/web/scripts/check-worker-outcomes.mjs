// @ts-check
// Counts what Cloudflare did with a Worker's requests over the last hours, from the account's Workers analytics, and
// fails when any was stopped for going over a limit (`exceededResources`: CPU time or memory, shown to a visitor as
// error 1102) or ended in an exception. The page check (`check-hosted-pages.mjs`) sees only its own requests; this
// sees every visitor's.
//   CLOUDFLARE_ACCOUNT_ID=<account> [HOURS=1] node scripts/check-worker-outcomes.mjs <kasor-devnet|kasor>
// It asks with Wrangler's login (`wrangler auth token`), or CLOUDFLARE_API_TOKEN when set.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const QUERY = `query ($account: String!, $worker: String!, $from: Time!, $to: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(limit: 1000, filter: { scriptName: $worker, datetime_geq: $from, datetime_leq: $to }) {
      dimensions { status }
      sum { requests }
      quantiles { cpuTimeP50 cpuTimeP99 }
    }
  } }
}`;

/** A visitor leaving early is not the Worker failing. */
const FINE = new Set(["success", "clientDisconnected"]);

/** @param {{dimensions:{status:string}, sum:{requests:number},quantiles:{cpuTimeP50:number,cpuTimeP99:number}}[]} rows */
export function verdict(rows) {
  const outcomes = rows.map((row) => ({
    status: row.dimensions.status,
    requests: row.sum.requests,
    cpuP50Ms: row.quantiles.cpuTimeP50 / 1000,
    cpuP99Ms: row.quantiles.cpuTimeP99 / 1000,
  }));
  const total = outcomes.reduce((sum, o) => sum + o.requests, 0);
  const failed = outcomes.filter((o) => !FINE.has(o.status)).reduce((sum, o) => sum + o.requests, 0);
  return { outcomes, total, failed, ok: total > 0 && failed === 0 };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const worker = process.argv[2];
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!worker || !account) {
    console.error(
      "usage: CLOUDFLARE_ACCOUNT_ID=<account> [HOURS=1] node scripts/check-worker-outcomes.mjs <worker>",
    );
    process.exit(2);
  }
  const token =
    process.env.CLOUDFLARE_API_TOKEN ??
    execFileSync("pnpm", ["exec", "wrangler", "auth", "token"], { encoding: "utf8" })
      .trim()
      .split("\n")
      .pop();
  const to = new Date();
  const from = new Date(to.getTime() - Number(process.env.HOURS ?? 1) * 3_600_000);
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      query: QUERY,
      variables: { account, worker, from: from.toISOString(), to: to.toISOString() },
    }),
  });
  const body = await res.json();
  const rows = body.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!rows) {
    console.error(
      `FAIL  Cloudflare did not answer the question: ${JSON.stringify(body.errors ?? res.status)}`,
    );
    process.exit(1);
  }
  const result = verdict(rows);
  for (const o of result.outcomes) {
    console.log(
      `${o.status.padEnd(20)} ${String(o.requests).padStart(7)} requests   CPU p50 ${o.cpuP50Ms} ms, p99 ${o.cpuP99Ms} ms`,
    );
  }
  console.log(
    `${result.ok ? "PASS" : "FAIL"}  ${worker}, ${from.toISOString()} to ${to.toISOString()}: ${result.failed} of ${result.total} requests failed`,
  );
  process.exit(result.ok ? 0 : 1);
}
