// Read-only: the newest transactions on a Card's Loan account with the exit event each one carries (repaid, sold, the Card
// becoming ours), decoded from the chain's own logs.
//   pnpm exec tsx scripts/decode-exit.ts <card address> [out.json]
import { writeFileSync } from "node:fs";
import { findLoanPda } from "@card-margin/sdk";
import { address, type Signature } from "@solana/kit";
import { rpc } from "../src/lib/chain";
import { exitFromLogs } from "../src/lib/exit";

const card = address(process.argv[2] ?? "");
const [loanAddress] = await findLoanPda({ card });
const history = await rpc.getSignaturesForAddress(loanAddress, { limit: 10, commitment: "confirmed" }).send();
const rows = [];
for (const entry of history) {
  const tx = await rpc.getTransaction(entry.signature as Signature, { maxSupportedTransactionVersion: 0, encoding: "json", commitment: "confirmed" }).send();
  const exit = entry.err ? undefined : exitFromLogs(tx?.meta?.logMessages ?? []);
  rows.push({
    signature: entry.signature,
    slot: String(entry.slot),
    blockTime: entry.blockTime ? String(entry.blockTime) : null,
    failed: entry.err ? JSON.stringify(entry.err, (_k, v) => (typeof v === "bigint" ? String(v) : v)) : null,
    exit: exit ? JSON.parse(JSON.stringify(exit, (_k, v) => (typeof v === "bigint" ? String(v) : v))) : null,
  });
}
const text = JSON.stringify({ card, loanAddress, transactions: rows }, null, 2);
console.log(text);
if (process.argv[3]) writeFileSync(process.argv[3], text);
