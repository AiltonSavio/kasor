//   SERVER_KEY_FILE=<server key> ANA_KEY_FILE=<key> BEN_KEY_FILE=<key> STATE_DIR=<dir for the records and the table> \
//     [MACHINE=pokemon_25] [QUESTION=rarity] [ANA_ANSWER=0] [MORE_KEY_FILES=<key>,<key>] [BASE_URL=http://localhost:<port>] \
//     pnpm --filter @kasor/web pack-split-devnet
// A question with more than two answers needs a key in MORE_KEY_FILES for each answer past Ana's and Ben's.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  buildSignedTransaction,
  fetchMaybePackSplit,
  fetchSplitConfig,
  findSplitConfigPda,
  findSplitPda,
  getJoinSplitInstructionAsync,
  getOpenSplitInstructionDataDecoder,
  KASOR_PROGRAM_ADDRESS,
  OPEN_SPLIT_DISCRIMINATOR,
  rpcAttemptChain,
  waitForAttempt,
} from "@kasor/sdk";
import {
  type Address,
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
  type Signature,
  type Transaction,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { COLLECTION, NETWORK, NETWORKS } from "../src/lib/config";
import type { Week } from "../src/lib/games/board";
import type { QuestionPrices, SplitSummary } from "../src/lib/packSplit/types";
import { type Pack, parseMachines } from "../src/lib/packs";
import { splitHandoverShare } from "../src/server/packCoreVerdicts";
import { splitChain } from "../src/server/packSplit/chain";
import { mainnetPulls } from "../src/server/packSplit/feed";
import { type OpenSplitReply, openSplit, recordMatches } from "../src/server/packSplit/open";
import { checkedInStock } from "../src/server/packSplit/packStock";
import type { QuestionId } from "../src/server/packSplit/pricing";
import { splitHandovers, splitRecords } from "../src/server/packSplit/records";
import { createSplitRunner } from "../src/server/packSplit/runner";
import { holdRunnerLock } from "../src/server/packSplit/runtime";
import { splitOutcomes } from "../src/server/packSplit/summaries";
import { cardRecord, collectorCrypt } from "../src/server/purchases/clients";
import { vaultApi } from "../src/server/vaultApi";
import { splitTable, devnetUsdcMint as usdcMint } from "./pack-split-table";
import { chainEvidence } from "./split-evidence";
import { failed, localBase, localJson, localSigner, publicPage, required, splitOff } from "./split-local";

const CC_API = "https://dev-gacha.collectorcrypt.com";
const rpcUrl = process.env.RPC ?? "https://api.devnet.solana.com";
const rpc = createSolanaRpc(rpcUrl);
const secretOf = (file: string) => new Uint8Array(JSON.parse(readFileSync(file, "utf8")));
const signerOf = (file: string) => createKeyPairSignerFromBytes(secretOf(file));
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

async function confirmed(signature: Signature) {
  const decided = await waitForAttempt({ signature }, rpcAttemptChain(rpc, "recent"), {
    more: (looks) => looks < 60,
  });
  if (decided.outcome === "landed") return signature;
  if (decided.outcome === "not-landed" && decided.why === "refused")
    throw new Error(`${signature} failed: ${JSON.stringify(decided.err)}`);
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

const ata = async (owner: Address) =>
  (await findAssociatedTokenPda({ owner, mint: usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
if (process.env.TOKEN !== undefined) {
  await tokenRun().catch(failed);
  await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
  process.exit(process.exitCode ?? 0);
}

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

const [splitConfigAddress] = await findSplitConfigPda();
const splitConfig = (await fetchSplitConfig(rpc, splitConfigAddress)).data;
const tableFile = join(stateDir, "lookup-table.txt");
let lookupTable: Address;
if (existsSync(tableFile)) {
  lookupTable = address(readFileSync(tableFile, "utf8").trim());
} else {
  const recentSlot = (await rpc.getSlot({ commitment: "finalized" }).send()) - 1n;
  const made = await splitTable(server, splitConfig.ccTreasury, recentSlot);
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

const cc = collectorCrypt(vaultApi({ api: CC_API, network: "devnet" }));
const chain = splitChain({
  rpc,
  rpcUrl,
  server,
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
  outcomes: splitOutcomes(join(stateDir, "outcomes.jsonl")),
  handovers: splitHandovers(join(stateDir, "handovers.jsonl")),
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
    attempt: chain.attempt,
    refund: logged("refund", chain.refund),
    reimburse: logged("reimburse", chain.reimburse),
    releaseLateCard: logged("release", chain.releaseLateCard),
    close: logged("close", chain.close),
    deliveryTransaction: chain.deliveryTransaction,
    cardOf: chain.cardOf,
    cardAt: chain.cardAt,
    quoteChecks: chain.quoteChecks,
  },
});
const { reachedDone, closed } = await waitForSplit(split, baseUrl ? undefined : runner.tick);
console.log(`split account ${closed ? "closed" : "still open"}`);
const winnerLine = await rpc
  .getSignaturesForAddress(split, { limit: 20 })
  .send()
  .then((s) => s.map((x) => x.signature));
console.log(`signatures on the split: ${winnerLine.length}`);
lock?.close();
if (!reachedDone || !closed) {
  console.error(
    `FAILED: ${reachedDone ? "the split reached Done but did not close" : "the split never reached Done"}`,
  );
  process.exit(1);
}

async function waitForSplit(split: Address, tick?: () => Promise<void>) {
  const read = () =>
    fetchMaybePackSplit(
      rpc,
      split,
      process.env.TOKEN === undefined ? undefined : { commitment: "confirmed" },
    );
  const until = Date.now() + 15 * 60_000;
  let last = "";
  let reachedDone = false;
  while (Date.now() < until) {
    const account = await read();
    if (!account.exists) {
      console.log("split closed");
      break;
    }
    const state = ["Open", "Full", "Paid", "Done", "Refunding", "Reimbursed", "Cancelled"][
      account.data.state
    ];
    if (state !== last) console.log(`state ${state}`);
    if (state === "Done") reachedDone = true;
    last = state;
    if (tick) await tick();
    await new Promise((r) => setTimeout(r, 5_000));
  }

  return { reachedDone, closed: !(await read()).exists };
}
async function tokenRun() {
  localBase();
  assert(NETWORK === "devnet", "Use NEXT_PUBLIC_NETWORK=devnet");
  const mint = address(required("TOKEN"));
  const machine = process.env.MACHINE ?? "pokemon_25";
  const question = process.env.QUESTION ?? "types";
  const anaAnswer = Number(process.env.ANA_ANSWER ?? 0);
  assert(anaAnswer === 0 || anaAnswer === 1, "ANA_ANSWER must be 0 or 1");
  const ana = await localSigner("ANA_KEY_FILE");
  const ben = await localSigner("BEN_KEY_FILE");
  assert.notEqual(ana.address, ben.address, "Ana and Ben need different wallets");
  const file = required("PACK_SPLIT_RECORDS_FILE");
  const records = () => (existsSync(file) ? readFileSync(file, "utf8") : "");
  const page = await publicPage(mint);
  assert(page?.draft.mint === mint && page.draft.actions?.split, splitOff);
  assert(page.draft.packs.includes(machine), `Publish ${machine} in PACKS first`);
  assert.equal(
    await rpc.getGenesisHash().send(),
    "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    "RPC must be Solana devnet",
  );
  const [configAddress] = await findSplitConfigPda();
  const config = async () => (await fetchSplitConfig(rpc, configAddress, { commitment: "confirmed" })).data;
  const initial = await config();
  const context = { network: "devnet", mint, page: page.id, revision: page.revision, source: "button" };
  const request = { player: ana.address, context, machine, question, answer: anaAnswer };
  const path = "/api/split/open";
  const beforeRecords = records();
  async function refuse(field: string, change: object) {
    const reply = await localJson<OpenSplitReply>(path, { ...request, ...change }, 403);
    assert(
      !reply.ok && reply.reason === "token-required" && !("transaction" in reply) && !("split" in reply),
      `${field}: expected token-required without a Split`,
    );
    assert(records() === beforeRecords, `${field}: Split records changed`);
    assert((await config()).nextSplitId === initial.nextSplitId, `${field}: next Split id changed`);
    console.log("PASS refused", field, "without creating a Split");
  }
  await refuse("wrong revision", { context: { ...context, revision: page.revision + 1 } });
  await refuse("invalid source", { context: { ...context, source: "invalid" } });
  const other = ["pokemon_25", "eipokemon_50", "eionepiece_25", "not-on-page"].find(
    (code) => !page.draft.packs.includes(code),
  );
  assert(other, "Choose a page with an excluded Pack");
  await refuse("excluded Pack", { machine: other });
  if (process.env.DISABLED_TOKEN) {
    const disabled = address(process.env.DISABLED_TOKEN);
    const off = await publicPage(disabled);
    assert(!off?.draft.actions?.split, "DISABLED_TOKEN has Split enabled");
    await refuse("disabled token", {
      context: {
        ...context,
        mint: disabled,
        page: off?.id ?? page.id,
        revision: off?.revision ?? page.revision,
      },
    });
  } else console.log("SKIP disabled mint refusal: DISABLED_TOKEN unset");
  const balance = async (player: Address) => {
    const account = await ata(player);
    try {
      return BigInt(
        (await rpc.getTokenAccountBalance(account, { commitment: "confirmed" }).send()).value.amount,
      );
    } catch {
      throw Error(`Cannot read USDC for ${player}. Check RPC and fund the devnet USDC account ${account}.`);
    }
  };
  const balances = async () => ({ Ana: await balance(ana.address), Ben: await balance(ben.address) });
  const before = await balances();
  /** The page's mint on the community board; the board counts a finalized handover a tick or two after the Split closes. */
  const onBoard = async () => {
    const { rows } = await localJson<Week>("/api/games/board");
    return rows.find((r) => r.mint === mint) ?? { total: 0, games: 0 };
  };
  const boardBefore = await onBoard();
  console.log("Starting USDC base units", before);
  const preview = await localJson<{ questions: QuestionPrices[] }>(path, {
    context,
    machine,
    player: ana.address,
    preview: true,
  });
  const offer = preview.questions.find((q) => q.id === question);
  assert(
    offer?.answers.length === 2,
    `Choose a currently offered two-Answer QUESTION. Offered: ${preview.questions.map((q) => q.id).join(", ")}`,
  );
  const benAnswer = 1 - anaAnswer;
  assert(
    before.Ana >= BigInt(offer.answers[anaAnswer].price) &&
      before.Ben >= BigInt(offer.answers[benAnswer].price),
    "Fund both wallets for their Answer prices",
  );
  const { packs } = await localJson<{ packs: Pack[] }>("/api/packs");
  const pack = packs.find((p) => p.code === machine);
  assert(pack, "Pack missing from the current catalogue");
  const pot = BigInt(Math.round(pack.price * 1e6));
  const opened = await localJson<OpenSplitReply>(path, request);
  assert(opened.ok, "Opening was refused");
  assert.deepEqual(
    opened.answers,
    offer.answers.map((a) => a.label),
    "Opening changed Answer labels",
  );
  assert.deepEqual(
    opened.prices,
    offer.answers.map((a) => a.price),
    "Opening changed prices",
  );
  assert.equal(
    opened.prices.reduce((sum, p) => sum + BigInt(p), 0n),
    pot,
    "Answer prices differ from full Pack price",
  );
  const { splitId } = opened;
  const split = address(opened.split);
  const [expected] = await findSplitPda({ splitId: initial.nextSplitId });
  assert(
    split === expected && opened.splitId === String(initial.nextSplitId),
    "Opening returned an unexpected Split id or address",
  );
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(opened.transaction));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  assert(msg.version === 0 && msg.instructions.length === 1, "Expected a single opening instruction");
  const ix = msg.instructions[0];
  assert(
    msg.staticAccounts[ix.programAddressIndex] === KASOR_PROGRAM_ADDRESS &&
      ix.data &&
      ix.accountIndices &&
      msg.staticAccounts[ix.accountIndices[0]] === ana.address &&
      msg.staticAccounts[ix.accountIndices[1]] === initial.server &&
      msg.staticAccounts[ix.accountIndices[4]] === split,
    "Check SplitConfig server key and opening accounts",
  );
  const data = getOpenSplitInstructionDataDecoder().decode(ix.data);
  assert(
    Buffer.from(data.discriminator).equals(Buffer.from(OPEN_SPLIT_DISCRIMINATOR)) &&
      data.answer === anaAnswer &&
      data.splitId === initial.nextSplitId,
    "Unexpected opening instruction",
  );
  assert.deepEqual(data.prices.map(String), opened.prices, "Transaction prices differ from opening");
  const record = splitRecords(file).byQuestion(Buffer.from(data.question).toString("hex"));
  assert(
    record &&
      record.split === split &&
      record.machine === machine &&
      record.questionId === question &&
      recordMatches(record, { ...data, opener: ana.address }),
    "Opening record missing or mismatched. Use the server's PACK_SPLIT_RECORDS_FILE",
  );
  assert.deepEqual(record.context, context, "Opening context changed");
  const opening = await sendSigned((await partiallySignTransaction([ana.keyPair], tx)) as Transaction);
  console.log("Ana opened", split, opening);
  async function readSplit(finished: boolean) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const { split: summary } = await localJson<{ split: SplitSummary }>(`/api/split/${split}`);
      if (finished && !summary.outcome) {
        await sleep(1500);
        continue;
      }
      assert(
        summary.address === split &&
          summary.id === splitId &&
          summary.machine === machine &&
          summary.question === question &&
          summary.title === offer?.title,
        "Split identity or question changed",
      );
      assert.deepEqual(summary.context, context, "Split context changed");
      assert.deepEqual(
        summary.answers.map((a) => a.label),
        offer.answers.map((a) => a.label),
        "Invitation Answers changed",
      );
      assert.deepEqual(
        summary.answers.map((a) => a.price),
        offer.answers.map((a) => a.price),
        "Invitation prices changed",
      );
      assert.equal(summary.answers[anaAnswer].holder, ana.address, "Ana's seat is missing");
      return summary;
    }
    throw Error("No stored outcome after closing. Check the Split runner log");
  }
  const invite = await readSplit(false);
  assert(
    invite.state === "Open" && !invite.answers[benAnswer].holder && invite.joinDeadline > Date.now() / 1000,
    "Ben's seat is no longer open",
  );
  const joining = await send(ben, [
    await getJoinSplitInstructionAsync({
      player: ben,
      split,
      escrow: await ata(split),
      playerToken: await ata(ben.address),
      usdcMint,
      answer: benAnswer,
      price: BigInt(invite.answers[benAnswer].price),
    }),
  ]);
  console.log("Ben joined", joining);
  const { closed } = await waitForSplit(split);
  assert(closed, "Split still open after 15 minutes. Check the runner log");
  const stored = await readSplit(true);
  assert(
    stored.state === "Closed" && stored.outcome && stored.score,
    "Missing finished Split outcome or score",
  );
  assert.equal(stored.answers[benAnswer].holder, ben.address, "Ben's seat is missing");
  let boardAfter = await onBoard();
  if ("scored" in stored.score) {
    for (let i = 0; i < 20 && boardAfter.games === boardBefore.games; i++) {
      await sleep(5_000);
      boardAfter = await onBoard();
    }
  }
  const board = {
    before: boardBefore,
    after: boardAfter,
    addedCents: boardAfter.total - boardBefore.total,
    addedGames: boardAfter.games - boardBefore.games,
  };
  const after = await balances();
  const change = { Ana: after.Ana - before.Ana, Ben: after.Ben - before.Ben };
  const evidence = await chainEvidence(rpcUrl, stored, initial.ccFeePayer, opening, joining);
  const loser = evidence.winner === ana.address ? "Ben" : "Ana";
  console.log(
    "PACK SPLIT EVIDENCE",
    JSON.stringify(
      {
        split,
        id: stored.id,
        question: stored.title,
        answers: stored.answers,
        pot,
        opening,
        joining,
        ...evidence,
        usdcBaseUnits: { before, after, change },
        loser,
        loserChange: change[loser],
        board,
        stored,
      },
      (_, v) => (typeof v === "bigint" ? String(v) : v),
      2,
    ),
  );
  assert.equal(
    change[loser],
    -BigInt(opened.prices[loser === "Ana" ? anaAnswer : benAnswer]),
    "Loser lost a different amount than their Answer price",
  );
  assert("scored" in stored.score, `The Split was not scored: ${JSON.stringify(stored.score)}`);
  assert.deepEqual(
    [board.addedGames, board.addedCents],
    [1, stored.score.scored.insuredValueCents],
    "The board did not add this Split once. Set BOARD_DB_FILE on the server, and run no other game meanwhile",
  );
}
