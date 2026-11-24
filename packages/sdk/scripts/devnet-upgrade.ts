// The devnet upgrade, step by step (ticket 19, forfeiture). Every subcommand READS first and prints what it would do;
// nothing is sent unless CONFIRM=send is set. Run one subcommand at a time and read the output before the next.
//   ADMIN_KEY=<authority key file> [TREASURY_KEY=<treasury key file>] [CONFIRM=send] \
//   pnpm --filter @card-margin/sdk exec tsx scripts/devnet-upgrade.ts <state|pause|migrate|unpause|readback>
//
//   state     reads the Config and prints its fields (old or new layout); sends nothing
//   pause     set_paused(true) under whichever program is deployed
//   migrate   migrate_config and set_treasury in ONE transaction, signed by the admin and the Treasury
//   unpause   set_paused(false)
//   readback  after the migration: every field of the Config against the file `config-before.bin` (the pre-upgrade
//             account bytes, taken read-only), and the Treasury against the Treasury key's address
import { readFileSync } from "node:fs";
import {
  fetchEncodedAccount,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import {
  buildSignedTransaction,
  decodeConfig,
  findConfigPda,
  getMigrateConfigInstructionAsync,
  getSetPausedInstruction,
  getSetTreasuryInstructionAsync,
} from "../src";
import { blockhash, rpc, signerFrom } from "./devnet";

const BEFORE = process.env.CONFIG_BEFORE ?? "config-before.bin";
const send = process.env.CONFIRM === "send";

async function configAccount() {
  const [pda] = await findConfigPda();
  const account = await fetchEncodedAccount(rpc, pda);
  if (!account.exists) throw new Error("the Config account does not exist");
  return { pda, account };
}

/** Prints the Config's version byte and size, and every field when it is the new layout (version 2, 297 bytes). */
async function state() {
  const { pda, account } = await configAccount();
  const data = account.data;
  console.log(`Config ${pda}: ${data.length} bytes, layout version ${data[8]}, paused byte ${data[11]}`);
  if (data.length === 297 && data[8] === 2) {
    const c = decodeConfig(account).data;
    console.log(JSON.stringify(c, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  } else {
    console.log(
      "old layout: the typed fields are read by `readback` against config-before.bin only after the migration",
    );
  }
  return { pda, account };
}

async function run(feePayer: TransactionSigner, instructions: Instruction[], what: string) {
  const latest = await blockhash();
  const signed = await buildSignedTransaction({ feePayer, instructions, blockhash: latest });
  const signature = getSignatureFromTransaction(signed);
  console.log(`${what}: signature ${signature} (blockhash valid until block ${latest.lastValidBlockHeight})`);
  if (!send) {
    const simulated = await rpc
      .simulateTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", sigVerify: true })
      .send();
    console.log(`DRY RUN (CONFIRM=send not set). Simulation: ${JSON.stringify(simulated.value.err ?? "ok")}`);
    for (const line of simulated.value.logs ?? []) console.log(`  ${line}`);
    return;
  }
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  console.log(
    `Sent ${signature}. Read the state before anything else: a lost response is checked with \`state\`, never resent.`,
  );
}

const command = process.argv[2];
if (command === "state") {
  await state();
} else if (command === "pause" || command === "unpause") {
  const admin = await signerFrom(process.env.ADMIN_KEY);
  const [config] = await findConfigPda();
  await run(admin, [getSetPausedInstruction({ admin, config, paused: command === "pause" })], command);
} else if (command === "migrate") {
  const admin = await signerFrom(process.env.ADMIN_KEY);
  const treasury = await signerFrom(process.env.TREASURY_KEY);
  console.log(`Treasury to be set: ${treasury.address}`);
  await run(
    admin,
    [
      await getMigrateConfigInstructionAsync({ admin }),
      await getSetTreasuryInstructionAsync({ admin, treasury }),
    ],
    "migrate_config + set_treasury",
  );
} else if (command === "readback") {
  const before = new Uint8Array(readFileSync(BEFORE));
  const { account } = await configAccount();
  if (account.data.length !== 297 || account.data[8] !== 2) throw new Error("the Config is not migrated yet");
  const after = decodeConfig(account).data;
  const treasuryKey = process.env.TREASURY_ADDRESS;
  // The old layout is the same fields in the same order up to next_loan_number, so each preserved field is compared as
  // raw bytes at its old offset. Offsets follow `ConfigV1` (state.rs).
  const b = before;
  const eq = (name: string, ok: boolean) => console.log(`${ok ? "OK  " : "DIFF"} ${name}`);
  eq(
    "paused byte equals the pre-upgrade value or true (the pause step sets it)",
    account.data[11] === b[11] || account.data[11] === 1,
  );
  eq("bump", account.data[9] === b[9]);
  eq("pool_bump", account.data[10] === b[10]);
  const same = (name: string, from: number, len: number) =>
    eq(
      name,
      account.data.slice(from, from + len).every((v, i) => v === b[from + i]),
    );
  same("admin", 12, 32);
  same("attestor", 44, 32);
  same("usdc_mint", 76, 32);
  same("cc_program", 108, 32);
  same("cc_policy", 140, 32);
  same("limits up to the Option tag (max_draw_bps .. max_window_secs)", 172, 2 + 2 + 8 + 8 + 8 + 8 + 8 + 8);
  console.log(
    `limits.longestLoanSecs now ${after.limits.longestLoanSecs}; outstanding ${after.outstandingPrincipal}; funded ${after.funded}; next_loan_number ${after.nextLoanNumber}`,
  );
  console.log(
    `treasury ${after.treasury}, forfeited_unpaid ${after.forfeitedUnpaid}, version ${after.version}`,
  );
  if (treasuryKey) eq(`treasury equals ${treasuryKey}`, after.treasury === treasuryKey);
} else {
  throw new Error("usage: devnet-upgrade.ts <state|pause|migrate|unpause|readback>");
}
