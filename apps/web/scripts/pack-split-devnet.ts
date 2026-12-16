//   SERVER_KEY_FILE=<server key> ANA_KEY_FILE=<key> BEN_KEY_FILE=<key> STATE_DIR=<dir for the records and the table> \
//     [MACHINE=pokemon_25] [QUESTION=rarity] [ANA_ANSWER=0] [MORE_KEY_FILES=<key>,<key>] [BASE_URL=http://localhost:<port>] \
//     pnpm --filter @kasor/web pack-split-devnet
// A question with more than two answers needs a key in MORE_KEY_FILES for each answer past Ana's and Ben's.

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
} from "@kasor/sdk";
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
import { PublicKey } from "@solana/web3.js";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { COLLECTION, NETWORKS } from "../src/lib/config";
import { parseMachines } from "../src/lib/packs";
import { splitHandoverShare } from "../src/server/packCoreVerdicts";
import { splitChain } from "../src/server/packSplit/chain";
import { mainnetPulls } from "../src/server/packSplit/feed";
import { type OpenSplitReply, openSplit } from "../src/server/packSplit/open";
import { checkedInStock } from "../src/server/packSplit/packStock";
import { sharedAddresses } from "../src/server/packSplit/payPack";
import type { QuestionId } from "../src/server/packSplit/pricing";
import { splitRecords } from "../src/server/packSplit/records";
import { createSplitRunner } from "../src/server/packSplit/runner";
import { holdRunnerLock } from "../src/server/packSplit/runtime";
import { cardRecord, collectorCrypt } from "../src/server/purchases/clients";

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
const more = await Promise.all(
  (process.env.MORE_KEY_FILES ?? "")
    .split(",")
    .filter((f) => f.length > 0)
    .map(signerOf),
);
const stateDir = required("STATE_DIR");
const machine = process.env.MACHINE ?? "pokemon_25";
const question = (process.env.QUESTION ?? "rarity") as QuestionId;
const anaAnswer = Number(process.env.ANA_ANSWER ?? 0);
const records = splitRecords(join(stateDir, "records.jsonl"));

async function confirmed(signature: Signature) {
  for (let i = 0; i < 60; i++) {
    const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
    if (status?.err) throw new Error(`${signature} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
      return signature;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`${signature} was not confirmed`);
}
const sendSigned = async (tx: Transaction) =>
  confirmed(
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(tx), {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send(),
  );
async function send(feePayer: KeyPairSigner, instructions: Instruction[]) {
  const blockhash = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
  return sendSigned(await buildSignedTransaction({ feePayer, instructions, blockhash }));
}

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

const baseUrl = process.env.BASE_URL;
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
        handoverShare: (code) => splitHandoverShare("devnet", code),
        pulls: mainnetPulls(),
        stock: (code) => checkedInStock("devnet", code),
        staleStock: (code) => console.error(`stale stock: ${code}`),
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
opened.answers.forEach((a, i) => {
  console.log(`  ${a}: ${Number(opened.prices[i]) / 1e6} USDC`);
});
const anaTx = await partiallySignTransaction(
  [ana.keyPair],
  getTransactionDecoder().decode(getBase64Encoder().encode(opened.transaction)),
);
console.log(`Ana takes "${opened.answers[anaAnswer]}": ${explorer(await sendSigned(anaTx as Transaction))}`);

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
const rest = opened.answers.map((_, i) => i).filter((i) => i !== anaAnswer && i !== benAnswer);
if (rest.length > more.length)
  throw new Error(`${rest.length} answers are left: set MORE_KEY_FILES to that many keys`);
for (const [n, answer] of rest.entries()) {
  const player = more[n];
  const sig = await send(player, [
    await getJoinSplitInstructionAsync({
      player,
      split,
      escrow: await ata(split),
      playerToken: await ata(player.address),
      usdcMint,
      answer,
      price: BigInt(opened.prices[answer]),
    }),
  ]);
  console.log(`${player.address} takes "${opened.answers[answer]}": ${explorer(sig)}`);
}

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
  alert: (event, detail) =>
    console.log(
      `alert ${event} ${JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
    ),
  cc: {
    generatePack: cc.generatePack,
    openPack: cc.openPack,
    quote: async (seller, card) => {
      const res = await fetch(`${CC_API}/api/buyback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerAddress: seller, nftAddress: card, sellerProgram: "kasor" }),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
    population: cardRecord(NETWORKS.devnet.marketApi),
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
    cardOf: chain.cardOf,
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
  if (!baseUrl) await runner.tick();
  await new Promise((r) => setTimeout(r, 5_000));
}

const account = await fetchMaybePackSplit(rpc, split);
console.log(`split account ${account.exists ? "still open" : "closed"}`);
const winnerLine = await rpc
  .getSignaturesForAddress(split, { limit: 20 })
  .send()
  .then((s) => s.map((x) => x.signature));
console.log(`signatures on the split: ${winnerLine.length}`);
lock?.close();
if (!reachedDone || account.exists) {
  console.error(
    `FAILED: ${reachedDone ? "the split reached Done but did not close" : "the split never reached Done"}`,
  );
  process.exit(1);
}
