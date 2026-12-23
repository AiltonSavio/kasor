import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import type { QueryClient } from "@tanstack/react-query";
import { fromBase64, rpc, sendAndConfirm } from "@/lib/chain";
import type { AppWallet } from "@/lib/wallet/types";
import { splitRead, tokenSplitRead } from "../data/splits";
import { usdcRead } from "../data/wallet";
import { seatMemoInstruction } from "./seatToken";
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

/**
 * `storefront`: the token page the Seat is taken from. `token`: the token the Player came to a shared Split with. Either
 * is what they play for, signed in the same transaction; with neither they play for the token the Split was opened for.
 */
export async function joinSplitWithWallet(
  wallet: AppWallet,
  split: SplitSummary,
  answer: number,
  check?: {
    client: QueryClient;
    storefront?: import("../tokenPack/community").SplitContext | undefined;
    token?: string | undefined;
  },
): Promise<string> {
  if (split.context || check?.storefront) {
    if (!check) throw new Error("Check the seat again.");
    const { client, storefront } = check;
    const fresh = await client.fetchQuery({ ...splitRead(split.address), staleTime: 0 });
    const seat = fresh?.answers[answer];
    const context = split.context;
    if (
      !context ||
      !fresh?.context ||
      (storefront && storefront.network !== context.network) ||
      fresh.context.network !== context.network ||
      fresh.context.mint !== context.mint ||
      fresh.context.page !== context.page ||
      fresh.context.revision !== context.revision ||
      fresh.address !== split.address ||
      fresh.machine !== split.machine ||
      fresh.question !== split.question ||
      fresh.state !== "Open" ||
      fresh.joinDeadline <= Date.now() / 1000 ||
      !seat ||
      seat.holder !== undefined ||
      seat.label !== split.answers[answer]?.label ||
      seat.price !== split.answers[answer]?.price ||
      fresh.answers.some((a) => a.holder === wallet.address)
    )
      throw new Error("This seat changed. Choose again.");
    // A shared invite belongs to an existing Split. Only a new storefront offer depends on the live page.
    if (
      storefront &&
      (!fresh.machine ||
        !(await client.fetchQuery(tokenSplitRead(storefront, fresh.machine, wallet.address))).some(
          (q) => q.id === fresh.question,
        ))
    )
      throw new Error("This page changed. Open it again.");
    if ((await client.fetchQuery(usdcRead(wallet.address))) < BigInt(seat.price))
      throw new Error("You need more USDC for this seat.");
    split = fresh;
  }
  const join = await joinInstruction(split, answer, wallet.address);
  const mint = check?.storefront?.mint ?? check?.token;
  const played = mint ? [seatMemoInstruction({ split: split.address, answer, mint }, wallet.address)] : [];
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(wallet.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) => appendTransactionMessageInstructions([join, ...played], m),
  );
  const signed = await wallet.signTransaction(
    new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))),
  );
  return sendAndConfirm(signed, lifetime.lastValidBlockHeight);
}
