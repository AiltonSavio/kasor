// A whole Pack Split on devnet (ticket 77): Ana opens a split through the server's open route and signs it, Ben takes the
// other answer, then the split runner buys the real pack from Collector Crypt, opens it and sends the Card to the winner.
//
//   SERVER_KEY_FILE=<server key> ANA_KEY_FILE=<key> BEN_KEY_FILE=<key> STATE_DIR=<dir for the records and the table> \
//     [MACHINE=pokemon_25] [QUESTION=gen1] [ANA_ANSWER=0] [BASE_URL=http://localhost:<port>] pnpm --filter @card-margin/web pack-split-devnet
//
// Ana and Ben need devnet SOL and USDC. Prints every signature and the checks it made.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildSignedTransaction,
  fetchMaybePackSplit,
  fetchSplitConfig,
  findConfigPda,
  findReimburseAuthorityPda,
  findSplitConfigPda,
  getCreateLookupTableInstructions,
  getJoinSplitInstructionAsync,
} from "@card-margin/sdk";
import {
  type Address,
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
  type Signature,
  type Transaction,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { PublicKey } from "@solana/web3.js";
import { COLLECTION } from "../src/lib/config";
import { parseMachines } from "../src/lib/packs";
import { splitChain } from "../src/server/packSplit/chain";
import { mainnetPulls } from "../src/server/packSplit/feed";
import { type OpenSplitReply, openSplit } from "../src/server/packSplit/open";
import { sharedAddresses } from "../src/server/packSplit/payPack";
import type { QuestionId } from "../src/server/packSplit/pricing";
import { splitRecords } from "../src/server/packSplit/records";
import { holdRunnerLock } from "../src/server/packSplit/runtime";
import { checkedInVerdict } from "../src/server/packCoreVerdicts";
import { createSplitRunner } from "../src/server/packSplit/runner";
import { collectorCrypt } from "../src/server/purchases/clients";

const CC_API = "https://dev-gacha.collectorcrypt.com";
const rpcUrl = process.env.RPC ?? "https://api.devnet.solana.com";
const rpc = createSolanaRpc(rpcUrl);
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const secretOf = (file: string) => new Uint8Array(JSON.parse(readFileSync(file, "utf8")));
const signerOf = (file: string) => createKeyPairSignerFromBytes(secretOf(file));
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

const serverFile = required("SERVER_KEY_FILE");
const server = await signerOf(serverFile);
const ana = await signerOf(required("ANA_KEY_FILE"));
const ben = await signerOf(required("BEN_KEY_FILE"));
const stateDir = required("STATE_DIR");
const machine = process.env.MACHINE ?? "pokemon_25";
const question = (process.env.QUESTION ?? "gen1") as QuestionId;
const anaAnswer = Number(process.env.ANA_ANSWER ?? 0);
const records = splitRecords(join(stateDir, "records.jsonl"));

async function confirmed(signature: Signature) {
  for (let i = 0; i < 60; i++) {
    const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
    if (status?.err) throw new Error(`${signature} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return signature;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`${signature} was not confirmed`);
}
const sendSigned = async (tx: Transaction) =>
  confirmed(
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: "base64", preflightCommitment: "confirmed" })
      .send(),
  );
async function send(feePayer: KeyPairSigner, instructions: Instruction[]) {
  const blockhash = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
  return sendSigned(await buildSignedTransaction({ feePayer, instructions, blockhash }));
}

// the shared payment accounts' lookup table: made once, kept in the state folder
const [configAddress] = await findConfigPda();
const [splitConfigAddress] = await findSplitConfigPda();
const [reimburseAuthority] = await findReimburseAuthorityPda();
const splitConfig = (await fetchSplitConfig(rpc, splitConfigAddress)).data;
const usdcMint = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const ata = async (owner: Address) =>
  (await findAssociatedTokenPda({ owner, mint: usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
const tableFile = join(stateDir, "lookup-table.txt");
let lookupTable: Address;
if (existsSync(tableFile)) {
  lookupTable = address(readFileSync(tableFile, "utf8").trim());
} else {
  const pk = (a: Address) => new PublicKey(a);
  const shared = sharedAddresses({
    config: pk(configAddress),
    splitConfig: pk(splitConfigAddress),
    reimburseAuthority: pk(reimburseAuthority),
    reimbursePool: pk(await ata(reimburseAuthority)),
    ccTreasury: pk(splitConfig.ccTreasury),
    usdcMint: pk(usdcMint),
    // the split's own accounts are not in the table
    split: pk(configAddress),
    escrow: pk(configAddress),
    reserve: pk(configAddress),
  }).map((k) => address(k.toBase58()));
  const recentSlot = (await rpc.getSlot({ commitment: "finalized" }).send()) - 1n;
  const made = await getCreateLookupTableInstructions({
    authority: server,
    payer: server,
    recentSlot,
    addresses: shared,
  });
  const sig = await send(server, made.instructions);
  lookupTable = made.lookupTable;
  writeFileSync(tableFile, lookupTable);
  console.log(`lookup table ${lookupTable} ${explorer(sig)}`);
  await new Promise((r) => setTimeout(r, 2_000));
}

// 1. Ana opens the split: through a running server's route with BASE_URL, else through the route's code here
const baseUrl = process.env.BASE_URL;
// a runner here takes the server key's one lock, as the server's lane does, before anyone stakes; held to the end
const lock = baseUrl ? undefined : holdRunnerLock(server.address);
if (!baseUrl && !lock) throw new Error("another process runs this server key's splits");
const devnetMachines = parseMachines(await (await fetch(`${CC_API}/api/machines`)).json());
const opened: OpenSplitReply = baseUrl
  ? await (
      await fetch(`${baseUrl}/api/split/open`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ player: ana.address, machine, question, answer: anaAnswer }),
      })
    ).json()
  : await openSplit(
  { player: ana.address, machine, question, answer: anaAnswer },
  {
    server,
    usdcMint,
    packs: async () => devnetMachines.filter((p) => p.code === machine),
    coreShare: (code) => checkedInVerdict("devnet", code, false)?.share,
    pulls: mainnetPulls(),
    splitConfig: async () => {
      const c = (await fetchSplitConfig(rpc, splitConfigAddress)).data;
      return { nextSplitId: c.nextSplitId, maxPot: c.maxPot, paused: c.paused };
    },
    blockhash: async () => (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value,
    putRecord: records.put,
  },
);
if (!opened.ok) throw new Error(`open refused: ${opened.reason}: ${opened.message}`);
console.log(`split ${opened.splitId} ${opened.split}: ${question} on ${machine}`);
opened.answers.forEach((a, i) => console.log(`  ${a}: ${Number(opened.prices[i]) / 1e6} USDC`));
const anaTx = await partiallySignTransaction(
  [ana.keyPair],
  getTransactionDecoder().decode(getBase64Encoder().encode(opened.transaction)),
);
console.log(`Ana takes "${opened.answers[anaAnswer]}": ${explorer(await sendSigned(anaTx as Transaction))}`);

// 2. Ben takes the other answer at the price on chain
const split = address(opened.split);
const benAnswer = anaAnswer === 0 ? 1 : 0;
const joinSig = await send(ben, [
  await getJoinSplitInstructionAsync({
    player: ben,
    split,
    escrow: await ata(split),
    playerToken: await ata(ben.address),
    usdcMint,
    answer: benAnswer,
    price: BigInt(opened.prices[benAnswer]),
  }),
]);
console.log(`Ben takes "${opened.answers[benAnswer]}": ${explorer(joinSig)}`);

// 3. the runner, on this split only, until it is done
const cc = collectorCrypt(CC_API);
const chain = splitChain({
  rpc,
  rpcUrl,
  server,
  serverSecret: secretOf(serverFile),
  lookupTable,
  collection: COLLECTION,
  records,
});
const logged =
  <A extends unknown[]>(name: string, act: (...args: A) => Promise<string>) =>
  async (...args: A) => {
    const sig = await act(...args);
    console.log(`${name}: ${explorer(sig)}`);
    return sig;
  };
const runner = createSplitRunner({
  now: Date.now,
  alert: (event, detail) => console.log(`alert ${event} ${JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`),
  cc: {
    generatePack: cc.generatePack,
    openPack: cc.openPack,
    quote: async (seller, card) => {
      const res = await fetch(`${CC_API}/api/buyback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerAddress: seller, nftAddress: card, sellerProgram: "card-margin" }),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
  },
  chain: {
    splits: async () => (await chain.splits()).filter((s) => s.address === split),
    buy: logged("buy", chain.buy),
    confirm: logged("confirm", chain.confirm),
    refund: logged("refund", chain.refund),
    reimburse: logged("reimburse", chain.reimburse),
    releaseLateCard: logged("release", chain.releaseLateCard),
    close: logged("close", chain.close),
    deliveryTransaction: chain.deliveryTransaction,
    cardAt: chain.cardAt,
  },
});
const until = Date.now() + 15 * 60_000;
let last = "";
let reachedDone = false;
while (Date.now() < until) {
  const account = await fetchMaybePackSplit(rpc, split);
  if (!account.exists) {
    console.log("split closed");
    break;
  }
  const state = ["Open", "Full", "Paid", "Done", "Refunding", "Reimbursed", "Cancelled"][account.data.state];
  if (state !== last) console.log(`state ${state}`);
  if (state === "Done") reachedDone = true;
  last = state;
  // with BASE_URL the server's own runner takes the steps
  if (!baseUrl) await runner.tick();
  await new Promise((r) => setTimeout(r, 5_000));
}

// 4. where the Card went
const account = await fetchMaybePackSplit(rpc, split);
console.log(`split account ${account.exists ? "still open" : "closed"}`);
const winnerLine = await rpc
  .getSignaturesForAddress(split, { limit: 20 })
  .send()
  .then((s) => s.map((x) => x.signature));
console.log(`signatures on the split: ${winnerLine.length}`);
lock?.close();
// a run passes only when a Card was confirmed and the split then closed: a timeout or a refund fails it
if (!reachedDone || account.exists) {
  console.error(`FAILED: ${reachedDone ? "the split reached Done but did not close" : "the split never reached Done"}`);
  process.exit(1);
}
