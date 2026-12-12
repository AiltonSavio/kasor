import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { fromBase64, rpc, sendAndConfirm } from "@/lib/chain";
import type { AppWallet } from "@/lib/wallet/types";
import { joinInstruction } from "./tokenSeat";
import type { SplitQuestionId, SplitSummary } from "./types";

/** `label`: the answer as the Player saw it in the price list. */
export type NewSplitInput = {
  context?: import("../tokenPack/community").SplitContext;
  price?: string;
  machine: string;
  question: SplitQuestionId;
  answer: number;
  label?: string;
};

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
      context: input.context,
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
  if (input.price !== undefined && price !== input.price)
    throw new Error("The seat price changed. Choose again.");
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
  const join = await joinInstruction(split, answer, wallet.address);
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
