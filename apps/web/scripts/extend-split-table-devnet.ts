// Appends what a pNFT, Legacy NFT or compressed confirmation repeats (Token Metadata, Auth Rules, the Foundation rule set,
// the Associated Token and System programs, Collector Crypt's policy; Bubblegum, account compression, noop, Collector
// Crypt's tree, its config and the Core collection) to the Pack Split lookup table, whose authority is the split server's
// key. Without them a value confirmation with a long Quote memo does not fit in a packet (ADRs 0011, 0012). Only the
// addresses the table lacks are sent, so it can be run again after a new standard adds some.
//   SERVER_KEY_FILE=<split server key> PACK_SPLIT_LOOKUP_TABLE=<table> [CONFIRM=send] pnpm exec tsx scripts/extend-split-table-devnet.ts

import {
  fetchConfig,
  findConfigPda,
  getExtendLookupTableInstructions,
  getSplitHandoverTableAddresses,
} from "@kasor/sdk";
import { loadSigner } from "@kasor/service";
import {
  address,
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { parseLookupTable } from "../src/lib/lookupTable";

const keyFile = process.env.SERVER_KEY_FILE;
const tableEnv = process.env.PACK_SPLIT_LOOKUP_TABLE;
if (!keyFile || !tableEnv) throw new Error("SERVER_KEY_FILE and PACK_SPLIT_LOOKUP_TABLE are needed");
const table = address(tableEnv);
const rpc = createSolanaRpc(process.env.RPC_URL ?? "https://api.devnet.solana.com");
const { signer: server } = await loadSigner(keyFile);

const entries = async () => {
  const { value } = await rpc.getAccountInfo(table, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value) throw new Error(`the table ${table} does not exist`);
  return parseLookupTable(getBase64Encoder().encode(value.data[0]) as Uint8Array);
};
const config = (await fetchConfig(rpc, (await findConfigPda())[0])).data;
const held = await entries();
const missing = getSplitHandoverTableAddresses(config.ccPolicy).filter((a) => !held.includes(a));
console.log(
  `the table holds ${held.length} addresses; missing ${missing.length}: ${missing.join(", ") || "none"}`,
);
if (missing.length === 0) process.exit(0);
if (process.env.CONFIRM !== "send") {
  console.log("dry run: set CONFIRM=send to extend it");
  process.exit(0);
}
const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
const signed = await signTransactionMessageWithSigners(
  pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(server, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) =>
      appendTransactionMessageInstructions(
        getExtendLookupTableInstructions({
          lookupTable: table,
          authority: server,
          payer: server,
          addresses: missing,
        }),
        m,
      ),
  ),
);
const signature = await rpc
  .sendTransaction(getBase64EncodedWireTransaction(signed), {
    encoding: "base64",
    preflightCommitment: "confirmed",
  })
  .send();
for (let i = 0; i < 40; i++) {
  const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
  if (status?.err) throw new Error(`the extension failed: ${JSON.stringify(status.err)}`);
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
  await new Promise((r) => setTimeout(r, 1000));
}
console.log(`extended: ${signature}`);
console.log(`the table now holds ${(await entries()).length} addresses`);
