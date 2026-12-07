import { getJoinSplitInstructionAsync } from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { fromBase64, rpc, sendAndConfirm } from "@/lib/chain";
import { USDC_MINT } from "@/lib/config";
import type { AppWallet } from "@/lib/wallet/types";
import type { QuestionPrices, SeatedSplit, SplitQuestionId, SplitSummary } from "./types";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

export async function getSplitPrices(machine: string): Promise<QuestionPrices[]> {
  return (
    await getJson<{ questions: QuestionPrices[] }>(`/api/split/prices?machine=${encodeURIComponent(machine)}`)
  ).questions;
}

export async function getFillingSplits(machine: string): Promise<SplitSummary[]> {
  return (await getJson<{ splits: SplitSummary[] }>(`/api/split/list?machine=${encodeURIComponent(machine)}`))
    .splits;
}

export async function getMySplits(player: string): Promise<SeatedSplit[]> {
  return (await getJson<{ splits: SeatedSplit[] }>(`/api/split/mine?player=${encodeURIComponent(player)}`))
    .splits;
}

export async function getSplit(split: string): Promise<SplitSummary | undefined> {
  const res = await fetch(`/api/split/${encodeURIComponent(split)}`, { cache: "no-store" });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`the split answered ${res.status}`);
  return ((await res.json()) as { split: SplitSummary }).split;
}

/** `label`: the answer as the Player saw it in the price list. */
export type NewSplitInput = { machine: string; question: SplitQuestionId; answer: number; label?: string };

export const ANSWERS_CHANGED =
  "This question's answers changed since you chose, as the pack's stock was read again. Nothing was paid: choose again.";

export type PreparedOpen = {
  transaction: string;
  lastValidBlockHeight: bigint;
  split: string;
  price: bigint;
};

export async function prepareOpenSplit(wallet: AppWallet, input: NewSplitInput): Promise<PreparedOpen> {
  const res = await fetch("/api/split/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      player: wallet.address,
      machine: input.machine,
      question: input.question,
      answer: input.answer,
    }),
  });
  const reply = (await res.json().catch(() => ({}))) as
    | {
        ok: true;
        transaction: string;
        lastValidBlockHeight: string;
        split: string;
        answers: string[];
        prices: string[];
      }
    | { ok: false; message?: string };
  if (!reply.ok) throw new Error(reply.message ?? "The split could not be opened.");
  if (input.label !== undefined && reply.answers[input.answer] !== input.label)
    throw new Error(ANSWERS_CHANGED);
  const price = reply.prices[input.answer];
  if (price === undefined) throw new Error("The split could not be opened.");
  return {
    transaction: reply.transaction,
    lastValidBlockHeight: BigInt(reply.lastValidBlockHeight),
    split: reply.split,
    price: BigInt(price),
  };
}

export async function openSplitWithWallet(wallet: AppWallet, input: NewSplitInput): Promise<string> {
  const prepared = await prepareOpenSplit(wallet, input);
  const signed = await wallet.signTransaction(fromBase64(prepared.transaction));
  await sendAndConfirm(signed, prepared.lastValidBlockHeight);
  return prepared.split;
}

export async function joinSplitWithWallet(
  wallet: AppWallet,
  split: SplitSummary,
  answer: number,
): Promise<string> {
  const price = split.answers[answer]?.price;
  if (price === undefined) throw new Error("This split has no such answer.");
  const at = address(split.address);
  const ata = async (owner: Address) =>
    (await findAssociatedTokenPda({ owner, mint: USDC_MINT, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
  const join = await getJoinSplitInstructionAsync({
    player: createNoopSigner(wallet.address),
    split: at,
    escrow: await ata(at),
    playerToken: await ata(wallet.address),
    usdcMint: USDC_MINT,
    answer,
    price: BigInt(price),
  });
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(wallet.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) => appendTransactionMessageInstructions([join], m),
  );
  const signed = await wallet.signTransaction(
    new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))),
  );
  return sendAndConfirm(signed, lifetime.lastValidBlockHeight);
}
