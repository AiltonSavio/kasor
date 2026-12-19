// Walks the real purchase and sale paths of a running Kasor site up to the signature, and signs nothing.
//
// It runs the page's own code (the Pack shelf, the sheet of tokens, the checks at the press) against the site's own
// routes, with a wallet that holds no key: asked to sign, it runs the transaction on the chain unsigned and declines.
// Each step prints PASS, or FAIL with the words the buyer would read. A Pack it reserves is given back before it ends.
//
//   pnpm --filter @kasor/web purchase-check [--site kasor.app | beta | http://localhost:3111] [--cases <file>]
//     [--only <words in a path's title>] [--wait <seconds between quote and press, default 2>] [--presses <n, default 2>]
//     [--network devnet|mainnet] [--journal] [--one-approval]
//
// Exit 0: every path passed. 1: a step failed. 2: the check could not run.
// The site's README section "Purchase check" has the rest.
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { resolve } from "node:path";
import { heldCards } from "./purchase-check/heldCard";
import { alertLine, failed, type PathReport, printed } from "./purchase-check/report";
import { networkOf, openSite } from "./purchase-check/site";

const SITES: Record<string, string> = { "kasor.app": "https://kasor.app", beta: "https://beta.kasor.app" };

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : (process.argv[at + 1] ?? "");
}

async function main(): Promise<number> {
  const started = Date.now();
  register("./purchase-check/resolve.mjs", import.meta.url);
  const named = flag("site") ?? process.env.BASE_URL ?? "kasor.app";
  const base = (SITES[named] ?? named).replace(/\/$/, "");
  const told = flag("network");
  if (told !== undefined && told !== "devnet" && told !== "mainnet")
    throw new Error("--network devnet|mainnet");
  const network = told ?? (await networkOf(base));
  const site = openSite(base, network);
  // The page's modules read the network as they load, so they load only now.
  const { payPath, sellPath, sheetPath, findCard, release, titleOf } = await import("./purchase-check/paths");
  // Stopped from outside (a unit's time limit, Ctrl-C), a path's own ending never runs: what it reserved is given back here.
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => {
      console.error(`The purchase check was stopped (${signal}).`);
      void release(site, (state, what, words) => console.error(`  ${state.toUpperCase()}  ${what}: ${words}`))
        .catch(() => undefined)
        .then(() => process.exit(2));
    });
  type Case = import("./purchase-check/paths").Case;

  const file =
    flag("cases") ??
    process.env.PURCHASE_CHECK_CASES ??
    resolve(import.meta.dirname, "purchase-check/cases.json");
  const only = flag("only")?.toLowerCase();
  const all = ((JSON.parse(readFileSync(file, "utf8")) as Record<string, Case[]>)[network] ?? []).filter(
    (c) => !only || titleOf(c).toLowerCase().includes(only),
  );
  const options = {
    waitMs: Number(flag("wait") ?? 2) * 1000,
    presses: Number(flag("presses") ?? 2),
    oneApproval: process.argv.includes("--one-approval"),
  };

  console.log(`Purchase check of ${base} (${network}), ${all.length} paths from ${file}\n`);
  // Found once and shared by the sale paths; a Card that moves during the run is replaced past it.
  const cards = heldCards((moved) => findCard(site, moved));
  const reports: PathReport[] = [];
  for (const c of all) {
    if (c.kind === "sheet") reports.push(await sheetPath(c));
    else reports.push(await (c.kind === "pay" ? payPath(site, c, options) : sellPath(site, c, cards)));
  }
  if (process.env.PURCHASE_CHECK_FORCE_FAIL === "1")
    reports.push({
      path: "A forced failure",
      steps: [{ state: "fail", what: "this run", words: "It was told to fail, to prove the alert arrives." }],
    });
  if (!reports.length) {
    console.log(`No path is set for ${network} in ${file}.`);
    return 2;
  }
  console.log(printed(reports, (Date.now() - started) / 1000));
  if (process.argv.includes("--journal")) {
    // For the unit that runs it after a deploy: a failed step is this line and a clean exit, so that any other
    // ending, a crash before here included, is the unit's failure.
    const line = alertLine(reports, process.env.KASOR_COMMIT);
    if (line) console.log(line);
    return 0;
  }
  return failed(reports).length ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`The purchase check could not run: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  },
);
