import { createHash } from "node:crypto";
import {
  findAssociatedTokenPda,
  findSplitPda,
  getOpenSplitInstructionAsync,
  TOKEN_PROGRAM_ADDRESS,
} from "@kasor/sdk";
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
import type { QuestionPrices } from "@/lib/packSplit/types";
import type { Pack } from "@/lib/packs";
import type { SplitContext } from "@/lib/tokenPack/community";
import { ANSWER_RULES, DECIDES_RULES } from "./answers";
import {
  isAttested,
  offeredQuestion,
  type PullHistory,
  type QuestionId,
  type StockValues,
  splitQuestion,
  stockIsCurrent,
  stockIsTallied,
} from "./pricing";
import { askedOn, STOCK_QUESTIONS, stockQuestion } from "./questions";

/**
 * The questions a split opens with, in the order a pack's screen shows them: "How rare is it?" on every pack, then its
 * own pack type's (ADR 0013). Each is asked only on its pack types (`askedOn`).
 */
const QUESTIONS: readonly QuestionId[] = STOCK_QUESTIONS.map((q) => q.id);
/** The questions a split may have opened with and is still decided by, offered or not. */
const DECIDED: readonly QuestionId[] = [...QUESTIONS, "grade", "gen1", "beat-the-pack", "tier"];
const asked = (id: QuestionId, code: string) => {
  const stocked = stockQuestion(id);
  return !!stocked && askedOn(stocked, code);
};
const MAX_ANSWERS = 6;
/** The share of a pack's pulls a split must be able to hand to its winner (ADR 0006, amended by ADR 0011). */
export const MIN_HANDOVER_SHARE = 0.98;

export type SplitRecord = {
  context?: SplitContext;
  splitId: string;
  split: string;
  question: string;
  machine: string;
  questionId: QuestionId;
  rules: string;
  snapshot: string;
  prices: string[];
  /** "How rare is it?": its cuts in graded copies, which its question hash covers. */
  cuts?: number[];
};

/** What a pack's Answers are priced from: none of it needs the split server's key. */
export type PriceDeps = {
  packs: () => Promise<Pack[]>;
  /** The share of the pack's pulls a split can hand over: Core, pNFT and Legacy NFT Cards. */
  handoverShare: (code: string) => number | undefined;
  pulls: (code: string) => Promise<PullHistory | undefined>;
  stock: (code: string) => StockValues | undefined;
  /** Told when a pack's recorded stock can no longer price its tier question. */
  staleStock: (code: string) => void;
  splitConfig: () => Promise<{ nextSplitId: bigint; maxPot: bigint; paused: boolean }>;
};

export type OpenSplitDeps = PriceDeps & {
  server: KeyPairSigner;
  usdcMint: Address;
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

type Refusal = { ok: false; reason: string; message: string };
const refuse = (reason: string, message: string): Refusal => ({ ok: false, reason, message });

const hashOfQuestion = (
  rules: string,
  id: string,
  splitId: bigint,
  opener: string,
  snapshot: string,
  cuts: readonly number[] | undefined,
) => sha256(`${rules}|${id}|${splitId}|${opener}|${snapshot}${cuts ? `|cuts=${cuts.join(",")}` : ""}`);

export type SplitOnChain = {
  splitId: bigint;
  opener: string;
  machine: Uint8Array | ReadonlyUint8Array;
  question: Uint8Array | ReadonlyUint8Array;
  questionKind: number;
};

// Keep the existing question format so an older runner can settle these records too.
function pageStamp({ network, mint, page, revision, source }: SplitContext) {
  return `|page=${sha256(JSON.stringify([network, mint, page, revision, source])).toString("hex")}`;
}

export function recordMatches(record: SplitRecord, split: SplitOnChain): boolean {
  if (typeof record.snapshot !== "string") return false;
  if (
    record.context ? !record.snapshot.endsWith(pageStamp(record.context)) : record.snapshot.includes("|page=")
  )
    return false;
  if (!DECIDES_RULES.includes(record.rules) || !DECIDED.includes(record.questionId)) return false;
  const cut = stockQuestion(record.questionId)?.answers.kind === "cut";
  if (cut !== (record.cuts !== undefined)) return false;
  const kind = isAttested(record.questionId) ? 0 : 1;
  const same = (a: Uint8Array | ReadonlyUint8Array, b: Buffer) => Buffer.from(a).equals(b);
  return (
    kind === split.questionKind &&
    same(split.machine, sha256(record.machine)) &&
    same(
      split.question,
      hashOfQuestion(
        record.rules,
        record.questionId,
        split.splitId,
        split.opener,
        record.snapshot,
        record.cuts,
      ),
    )
  );
}
const sha256 = (text: string) => createHash("sha256").update(text).digest();

type Splittable = { machine: Pack; pot: bigint; nextSplitId: bigint };

/** The pack a split may be opened on, or why not: the gates no question's prices can lift. */
async function splittable(code: string, deps: PriceDeps): Promise<Splittable | Refusal> {
  const machine = (await deps.packs()).find((p) => p.code === code);
  if (!machine) return refuse("machine-not-offered", "This pack is not offered.");
  if ((deps.handoverShare(machine.code) ?? 0) < MIN_HANDOVER_SHARE) {
    return refuse("cards-not-handed-over", "This pack can hold Cards a split cannot hand over.");
  }
  const config = await deps.splitConfig();
  if (config.paused) return refuse("paused", "Pack Splits are paused.");
  const pot = BigInt(Math.round(machine.price * 1_000_000));
  if (pot > config.maxPot) return refuse("pot-above-max", "This pack costs more than a split may hold.");
  return { machine, pot, nextSplitId: config.nextSplitId };
}

/** What a pack's questions are priced from. Stock questions never read pull history, so skip fetching it for them. */
const sources = async (machine: Pack, deps: PriceDeps, needPulls: boolean) => ({
  pulls: needPulls ? await deps.pulls(machine.code).catch(() => undefined) : undefined,
  stock: deps.stock(machine.code),
});

/** Every question a split can be opened with on this pack, priced: none when no split can be opened on it. */
export async function offeredQuestions(code: string, deps: PriceDeps): Promise<QuestionPrices[]> {
  const target = await splittable(code, deps);
  if ("reason" in target) return [];
  const { machine, pot } = target;
  const needPulls = QUESTIONS.some((id) => asked(id, code) && !stockQuestion(id));
  const priceFrom = await sources(machine, deps, needPulls);
  const { stock } = priceFrom;
  if (stock && !(stockIsCurrent(machine, stock) && stockIsTallied(stock))) deps.staleStock(code);
  return QUESTIONS.flatMap((id) => {
    if (!asked(id, code)) return [];
    const offered = offeredQuestion(id, machine, pot, priceFrom);
    if (!offered) return [];
    const { title, answers } = splitQuestion(id, machine, offered.cuts);
    return [
      {
        id,
        title,
        answers: answers.map((label, i) => ({
          label,
          price: String(offered.prices[i]),
          odds: offered.odds[i] ?? 0,
        })),
      },
    ];
  });
}

export async function openSplit(
  input: OpenSplitInput,
  deps: OpenSplitDeps,
  reservation?: { context: SplitContext; balance: bigint; current: () => boolean },
): Promise<OpenSplitReply> {
  if (!asked(input.question, input.machine)) return refuse("no-such-question", "This question is not asked.");
  if (input.player === deps.server.address) return refuse("player-is-server", "The server cannot play.");
  const target = await splittable(input.machine, deps);
  if ("reason" in target) return target;
  const { machine, pot } = target;

  const offered = offeredQuestion(
    input.question,
    machine,
    pot,
    await sources(machine, deps, !stockQuestion(input.question)),
  );
  if (!offered) return refuse("question-not-offered", "This question cannot be priced on this pack.");
  const { prices, cuts } = offered;
  const snapshot = offered.snapshot + (reservation ? pageStamp(reservation.context) : "");
  const question = splitQuestion(input.question, machine, cuts);
  if (!Number.isInteger(input.answer) || input.answer < 0 || input.answer >= prices.length) {
    return refuse("no-such-answer", "This question has no such answer.");
  }

  if (reservation && reservation.balance < prices[input.answer])
    return refuse("balance", "You need more USDC for this seat.");
  const splitId = target.nextSplitId;
  const questionHash = hashOfQuestion(ANSWER_RULES, question.id, splitId, input.player, snapshot, cuts);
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
  if (reservation && !reservation.current())
    return refuse("page-changed", "This page changed. Open it again.");
  await deps.putRecord({
    ...(reservation && { context: reservation.context }),
    splitId: splitId.toString(),
    split,
    question: questionHash.toString("hex"),
    machine: machine.code,
    questionId: question.id,
    rules: ANSWER_RULES,
    snapshot,
    prices: priceText,
    ...(cuts ? { cuts } : {}),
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
