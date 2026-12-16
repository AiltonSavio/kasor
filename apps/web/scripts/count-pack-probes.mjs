// @ts-check
// Counts the generatePack probes a Worker sends (`[pack probe]` lines, one per probe, `server/probeStore.ts`) and fails
// when more than three went out in any one hour, the budget `probeBudget` holds (`server/packCards.ts`).
//   [MINUTES=60] [OUT=<capture file>] node scripts/count-pack-probes.mjs kasor-devnet   tails the Worker for MINUTES
//   node scripts/count-pack-probes.mjs --file <capture file>                          counts an earlier capture
// A capture is `wrangler tail <worker> --format json` output. The Worker's stored logs are not readable with Wrangler's
// login, so the tail sees only what happens while it runs: load the pack list meanwhile to make the Worker probe.
import { spawn } from "node:child_process";
import { createWriteStream, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PER_HOUR = 3;
const HOUR_MS = 3_600_000;

/** Every probe in a capture: the tail writes its events as JSON objects one after another. */
/** @param {string} text */
export function probesIn(text) {
  const probes = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" && depth++ === 0) start = i;
    else if (c === "}" && --depth === 0) {
      const event = JSON.parse(text.slice(start, i + 1));
      for (const log of event.logs ?? []) {
        const line = (log.message ?? []).map(String).join(" ");
        const at = line.indexOf("[pack probe] ");
        if (at >= 0) probes.push(JSON.parse(line.slice(at + "[pack probe] ".length)));
      }
    }
  }
  return probes;
}

/** The most probes sent within any one hour. */
/** @param {{at:string}[]} probes */
export function busiestHour(probes) {
  const times = probes.map((p) => Date.parse(p.at)).sort((a, b) => a - b);
  let most = 0;
  for (let first = 0, last = 0; last < times.length; last++) {
    while (times[last] - times[first] >= HOUR_MS) first++;
    most = Math.max(most, last - first + 1);
  }
  return most;
}

/**
 * @param {string} worker
 * @param {number} minutes
 * @param {string} out
 */
async function capture(worker, minutes, out) {
  const file = createWriteStream(out);
  const tail = spawn("pnpm", ["exec", "wrangler", "tail", worker, "--format", "json"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  tail.stdout.pipe(file);
  console.log(`tailing ${worker} for ${minutes} minutes into ${out}`);
  await new Promise((resolve) => setTimeout(resolve, minutes * 60_000));
  tail.kill("SIGINT");
  await new Promise((resolve) => file.on("close", resolve));
  return readFileSync(out, "utf8");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [first, second] = process.argv.slice(2);
  if (!first || (first === "--file" && !second)) {
    console.error(
      "usage: [MINUTES=60] [OUT=<file>] node scripts/count-pack-probes.mjs <worker> | --file <capture>",
    );
    process.exit(2);
  }
  const text =
    first === "--file"
      ? readFileSync(second, "utf8")
      : await capture(
          first,
          Number(process.env.MINUTES ?? 60),
          process.env.OUT ?? `pack-probes-${Date.now()}.jsonl`,
        );
  const probes = probesIn(text);
  for (const p of probes) console.log(`${p.at}  ${p.code}  ${p.outcome}`);
  const most = busiestHour(probes);
  console.log(
    `${most <= PER_HOUR ? "PASS" : "FAIL"}  ${probes.length} probes; at most ${most} in any one hour (budget ${PER_HOUR})`,
  );
  process.exit(most <= PER_HOUR ? 0 : 1);
}
