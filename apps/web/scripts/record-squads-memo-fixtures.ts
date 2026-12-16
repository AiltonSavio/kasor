import { mkdir, writeFile } from "node:fs/promises";
import { jsonRpc } from "../src/server/purchases/clients.ts";

// Devnet transactions in which a Squads v4 vault signs a Memo v2 claim (kasor:claim:v1:<mint>:<delegate>), plus
// look-alikes the check must refuse. The multisig is 2 of 3 (three throwaway members, every permission), time lock 0,
// no config authority; each vault case went through vaultTransactionCreate, proposalCreate, two proposalApprove and
// vaultTransactionExecute. Cases: delegation (the claim), memo-v1 (Memo v1, not v2), memo-without-vault (right text,
// no vault account), member-signed (no Squads: a member signs the memo itself), failed (the claim followed by a
// transfer the vault cannot pay, executed with skipPreflight so it lands with meta.err set). The creation script lives
// outside the repo. Re-read from apps/web with
// pnpm exec tsx scripts/record-squads-memo-fixtures.ts   (DEVNET_RPC_URL overrides https://api.devnet.solana.com)
const multisig = "9GuX9XPzQP1P2urJw7xa3aMBt2nnByXYxQscCdNFEaZg";
const vault = "7xJGXUg6iVEfJNstVsTiFEukNzpcc2q3fuiZTeWEL1wj";
const delegate = "5V3qpSuw3XmjuZzy2qP54nBeTo8osceL7ki9QuSyPAFN";
const mint = "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv";
const signatures = {
  delegation: "565Svuc7rxqZGkbG84TsMcXw5ANNNXNzbWr7txzi2vDmsQ6vV1RutoJi1V4Vm7NDLmxvQn3R2ztUz9C5NFGCSJfP",
  "memo-v1": "3wDmr8HGfXK6fYdM25gXSB6tyLCgDRAAYQMxuiKUQQj6LEpf351r7wiXDFjNLKfeWDTKCnCSj2xUATMyvBVBjD3m",
  "memo-without-vault":
    "4QSZWFZNQg2jA9SxDJvQtVVx75RFVTjY524LYSLXyK7oYMyrr39QRjwUw9eK54q89bMyfXPm4RgtuAYic9xdMXM4",
  failed: "5mMHyfjRGAhsahyycq2MxjbBGSGWtFBz2EagLB4jBennhrpC8kzLMFu3m3H6Ny5GHkjK4UaDXtnWoCBjgZpwhnhZ",
  "member-signed": "2MXmkzSb8ti5HdyvX2Qt45NB27THTYgu1PNUTkuwHhCYV3nRfhGfhXks7Awn1tUsJeHTNPqTTvyFT8yCdALZHMaa",
};

const rpc = jsonRpc(process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com");
const dir = new URL("../test/fixtures/control/squads-memo/", import.meta.url);
await mkdir(dir, { recursive: true });
const write = (name: string, record: unknown) =>
  writeFile(new URL(`${name}.json`, dir), `${JSON.stringify(record, null, 2)}\n`);

const account = await rpc<{
  context: { slot: number };
  value: { owner: string; executable: boolean; data: [string, string] } | null;
}>("getAccountInfo", [multisig, { encoding: "base64", commitment: "finalized" }]);
if (!account.value) throw Error("The multisig account is missing");
const { owner, executable, data } = account.value;
await write("multisig", {
  slot: account.context.slot,
  multisig,
  vaultIndex: 0,
  vault,
  delegate,
  mint,
  account: { owner, executable, data },
});
console.log("multisig", account.context.slot);

for (const [name, signature] of Object.entries(signatures)) {
  const transaction = await rpc<unknown>("getTransaction", [
    signature,
    { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 1 },
  ]);
  if (!transaction) throw Error(`${name}: ${signature} is not finalized`);
  await write(name, { case: name, signature, transaction });
  console.log(name, signature);
}
