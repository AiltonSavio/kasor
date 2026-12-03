import { createHash } from "node:crypto";
import { findSplitPda, getOpenSplitInstructionAsync } from "@kasor/sdk";
import {
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type KeyPairSigner,
  partiallySignTransaction,
  pipe,
  type ReadonlyUint8Array,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { Pack } from "@/lib/packs";
import { ANSWER_RULES, type CardFacts, DECIDES_RULES } from "./answers";
import { priceQuestion, type QuestionId, splitQuestion } from "./pricing";

const QUESTIONS: readonly QuestionId[] = ["tier", "beat-the-pack", "grade", "gen1"];
const MAX_ANSWERS = 6;
export const MIN_CORE_SHARE = 0.98;

export type SplitRecord = {
  splitId: string;
  split: string;
  question: string;
  machine: string;
  questionId: QuestionId;
  rules: string;
  snapshot: string;
  prices: string[];
};

export type OpenSplitDeps = {
  server: KeyPairSigner;
  usdcMint: Address;
  packs: () => Promise<Pack[]>;
  coreShare: (code: string) => number | undefined;
  pulls: (code: string) => Promise<{ cards: CardFacts[]; snapshot: string } | undefined>;
  splitConfig: () => Promise<{ nextSplitId: bigint; maxPot: bigint; paused: boolean }>;
  blockhash: () => Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }>;
  putRecord: (record: SplitRecord) => Promise<void>;
};

export type OpenSplitInput = { player: Address; machine: string; question: QuestionId; answer: number };

export type OpenSplitReply =
  | {
      ok: true;
      transaction: string;
      lastValidBlockHeight: string;
      split: string;
      splitId: string;
      answers: string[];
      prices: string[];
    }
  | { ok: false; reason: string; message: string };

const refuse = (reason: string, message: string): OpenSplitReply => ({ ok: false, reason, message });

const hashOfQuestion = (rules: string, id: string, splitId: bigint, opener: string, snapshot: string) =>
  sha256(`${rules}|${id}|${splitId}|${opener}|${snapshot}`);

export type SplitOnChain = {
  splitId: bigint;
  opener: string;
  machine: Uint8Array | ReadonlyUint8Array;
  question: Uint8Array | ReadonlyUint8Array;
  questionKind: number;
};

export function recordMatches(record: SplitRecord, split: SplitOnChain): boolean {
  if (!DECIDES_RULES.includes(record.rules) || !QUESTIONS.includes(record.questionId)) return false;
  const kind = record.questionId === "grade" || record.questionId === "gen1" ? 0 : 1;
  const same = (a: Uint8Array | ReadonlyUint8Array, b: Buffer) => Buffer.from(a).equals(b);
  return (
    kind === split.questionKind &&
    same(split.machine, sha256(record.machine)) &&
    same(
      split.question,
      hashOfQuestion(record.rules, record.questionId, split.splitId, split.opener, record.snapshot),
    )
  );
}
const sha256 = (text: string) => createHash("sha256").update(text).digest();

export async function openSplit(input: OpenSplitInput, deps: OpenSplitDeps): Promise<OpenSplitReply> {
  if (!QUESTIONS.includes(input.question)) return refuse("no-such-question", "This question is not asked.");
  if (input.player === deps.server.address) return refuse("player-is-server", "The server cannot play.");
  const machine = (await deps.packs()).find((p) => p.code === input.machine);
  if (!machine) return refuse("machine-not-offered", "This pack is not offered.");
  if ((deps.coreShare(machine.code) ?? 0) < MIN_CORE_SHARE) {
    return refuse("machine-not-core", "This pack can hold Cards a split cannot hand over.");
  }
  const config = await deps.splitConfig();
  if (config.paused) return refuse("paused", "Pack Splits are paused.");
  const pot = BigInt(Math.round(machine.price * 1_000_000));
  if (pot > config.maxPot) return refuse("pot-above-max", "This pack costs more than a split may hold.");

  const question = splitQuestion(input.question, machine);
  const history = await deps.pulls(machine.code);
  const prices = history && priceQuestion(question, history.cards, pot);
  if (!history || !prices) {
    return refuse("question-not-offered", "This pack's recent pulls cannot price this question.");
  }
  if (!Number.isInteger(input.answer) || input.answer < 0 || input.answer >= prices.length) {
    return refuse("no-such-answer", "This question has no such answer.");
  }

  const splitId = config.nextSplitId;
  const questionHash = hashOfQuestion(ANSWER_RULES, question.id, splitId, input.player, history.snapshot);
  const [split] = await findSplitPda({ splitId });
  const ata = async (owner: Address) =>
    (await findAssociatedTokenPda({ owner, mint: deps.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
  const instruction = await getOpenSplitInstructionAsync({
    opener: createNoopSigner(input.player),
    server: deps.server,
    escrow: await ata(split),
    openerToken: await ata(input.player),
    usdcMint: deps.usdcMint,
    splitId,
    machine: sha256(machine.code),
    buybackBps: Math.round(machine.buybackPct * 100),
    question: questionHash,
    questionKind: question.kind,
    bounds: [...question.bounds, ...Array(MAX_ANSWERS - question.bounds.length).fill(0n)],
    prices,
    answer: input.answer,
  });
  const lifetime = await deps.blockhash();
  const unsigned = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(input.player, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstructions([instruction], m),
    ),
  );
  const signed = await partiallySignTransaction([deps.server.keyPair], unsigned);

  const priceText = prices.map(String);
  await deps.putRecord({
    splitId: splitId.toString(),
    split,
    question: questionHash.toString("hex"),
    machine: machine.code,
    questionId: question.id,
    rules: ANSWER_RULES,
    snapshot: history.snapshot,
    prices: priceText,
  });
  return {
    ok: true,
    transaction: getBase64EncodedWireTransaction(signed),
    lastValidBlockHeight: lifetime.lastValidBlockHeight.toString(),
    split,
    splitId: splitId.toString(),
    answers: question.answers,
    prices: priceText,
  };
}
