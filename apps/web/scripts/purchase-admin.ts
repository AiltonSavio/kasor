// Operator commands for the purchase service (ticket 61). The server owns the purchase file, so this writes a command
// into PURCHASE_ADMIN_DIR and waits for the server's result. Run it as the service's user.
//
//   PURCHASE_ADMIN_DIR=<folder> pnpm exec tsx scripts/purchase-admin.ts adopt <payment signature>
//   ...                                                              adopt-wallet <wallet> [RPC_URL=<rpc>]
//   ...                                                              record-refund <purchase id> <refund signature> <note>
//   ...                                                              write-off <purchase id> <note>
//   ...                                                              deliver <purchase id> <sending signature> <Card> <name>
//   ...                                                              prove <purchase id> <archival RPC URL> [second RPC URL]
//
// adopt: a finalized pack payment the server has no record of (or gave up on) becomes a paid Purchase and is opened.
// adopt-wallet: every transaction of the wallet's USDC account is offered for adoption; the server keeps only pack
// payments. record-refund: notes a refund Collector Crypt already made (the server checks that transaction paid the
// pack's amount back to the Player); it sends no money. write-off: the operator's verdict on a paid pack that was
// neither opened nor refunded. deliver: a delivery the server held for a person (a disputed Card); the server checks the
// transaction again. prove: runs the Expiry proof for an accepted payment on a provider that still has the blocks; where
// the server needs two providers to agree, a second one must be named.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { fallbackRpc, NET } from "../src/lib/config";

const dir = process.env.PURCHASE_ADMIN_DIR;
if (!dir) {
  console.error("PURCHASE_ADMIN_DIR must name the server's command folder");
  process.exit(2);
}
mkdirSync(dir, { recursive: true, mode: 0o700 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(command: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
  const id = randomUUID();
  const path = join(dir as string, `${id}.json`);
  writeFileSync(`${path}.tmp`, JSON.stringify({ id, ...command }), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
  const resultPath = join(dir as string, `${id}.result.json`);
  // a proof against an archive can take minutes; everything else answers within a pass of the server's loop
  const tries = command.action === "prove" ? 1800 : 120;
  for (let i = 0; i < tries; i++) {
    if (existsSync(resultPath)) {
      const result = JSON.parse(readFileSync(resultPath, "utf8")) as { ok: boolean; message: string };
      rmSync(resultPath, { force: true });
      return result;
    }
    await sleep(500);
  }
  return {
    ok: false,
    message: `no result yet for command ${id}: is the server running with PURCHASE_ADMIN_DIR=${dir}? The command is still in the folder; its result will be written to ${id}.result.json there.`,
  };
}

const argv = process.argv.slice(2);
// `--revision <n>`: apply only if the Purchase is still at that revision (as `GET /api/purchases/<id>` shows it)
const flag = argv.indexOf("--revision");
const revision = flag >= 0 ? Number(argv[flag + 1]) : undefined;
if (flag >= 0) argv.splice(flag, 2);
const [action, ...args] = argv;
/** Prints a command's result and makes the exit code say whether it was applied. */
const report = (result: { ok: boolean; message: string }) => {
  console.log(result);
  if (!result.ok) process.exitCode = 1;
};
if (action === "adopt" && args[0]) {
  report(await send({ action: "adopt", signature: args[0] }));
} else if (action === "adopt-wallet" && args[0]) {
  const rpc = process.env.RPC_URL ?? fallbackRpc();
  const [token] = await findAssociatedTokenPda({
    owner: address(args[0]),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: address(NET.usdcMint),
  });
  let before: string | undefined;
  let offered = 0;
  let adopted = 0;
  for (;;) {
    const res = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSignaturesForAddress",
        params: [token, { limit: 1000, commitment: "finalized", ...(before ? { before } : {}) }],
      }),
    });
    const answer = (await res.json().catch(() => undefined)) as
      | { result?: { signature: string; err: unknown }[]; error?: { message: string } }
      | undefined;
    // a scan that could not read a page has not covered the wallet: it must fail, not report a short list
    if (!res.ok || !answer || answer.error || !Array.isArray(answer.result)) {
      console.error(`the RPC did not return the wallet's transactions (${res.status} ${answer?.error?.message ?? ""}); nothing can be concluded, run it again`);
      process.exit(1);
    }
    const page = answer.result;
    for (const entry of page) {
      if (typeof entry.signature !== "string" || !("err" in entry)) {
        console.error("the RPC returned an entry without a signature or an outcome; nothing can be concluded, run it again");
        process.exit(1);
      }
      if (entry.err !== null) continue;
      offered++;
      const result = await send({ action: "adopt", signature: entry.signature });
      // a transaction the list named but the server could not read, or a command with no result: the scan is not complete
      if (result.message.startsWith("no result") || result.message.startsWith("the chain has no finalized transaction")) {
        console.error(`${entry.signature}: ${result.message}`);
        process.exit(1);
      }
      if (result.ok) {
        adopted++;
        console.log(`${entry.signature}: ${result.message}`);
      }
    }
    if (page.length < 1000) break;
    before = page.at(-1)?.signature;
  }
  console.log(`offered ${offered} transactions; ${adopted} are pack payments the server now holds`);
} else if (action === "record-refund" && args[0] && args[1] && args[2]) {
  report(await send({ revision, action: "refund", purchase: args[0], signature: args[1], note: args.slice(2).join(" ") }));
} else if (action === "deliver" && args[0] && args[1] && args[2] && args[3]) {
  report(await send({ revision, action: "deliver", purchase: args[0], signature: args[1], card: args[2], name: args.slice(3).join(" ") }),
  );
} else if (action === "prove" && args[0] && args[1]) {
  report(await send({ revision, action: "prove", purchase: args[0], rpcUrl: args[1], rpcUrl2: args[2] }));
} else if (action === "write-off" && args[0] && args[1]) {
  report(await send({ revision, action: "write-off", purchase: args[0], note: args.slice(1).join(" ") }));
} else {
  console.error("usage: purchase-admin.ts adopt <signature> | adopt-wallet <wallet> | record-refund <purchase> <signature> <note> | write-off <purchase> <note> | deliver <purchase> <signature> <card> <name> | prove <purchase> <rpc> [rpc2]");
  process.exit(2);
}
