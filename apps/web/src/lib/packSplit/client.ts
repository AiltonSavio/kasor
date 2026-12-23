import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import type { QueryClient } from "@tanstack/react-query";
import { definitelyNotLanded, fromBase64, rpc, TransactionExpired } from "@/lib/chain";
import type { AppWallet } from "@/lib/wallet/types";
import { splitRead, tokenSplitRead } from "../data/splits";
import { usdcRead } from "../data/wallet";
import { type Waiting, waitingMatch } from "./offer";
import { SeatUnsure, sendSeat, settleSeat } from "./paidSeat";
import { seatMemoInstruction } from "./seatToken";
import { cancelInstruction, joinInstruction } from "./tokenSeat";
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

const NOT_MOVED = "The splits could not be brought together. Nothing was moved.";

/** The move was sent and its result could not be read: the Player's seat may already be in the other Split. */
export class MoveUnsure extends Error {
  constructor(cause: unknown) {
    super("We could not confirm the move yet. If it went through, this page takes you to the other split.", {
      cause,
    });
    this.name = "MoveUnsure";
  }
}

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
  await settleSeat(wallet.address);
  const prepared = await prepareOpenSplit(wallet, input);
  const signed = await wallet.signTransaction(fromBase64(prepared.transaction));
  await sendSeat(wallet.address, prepared.split, signed, prepared.lastValidBlockHeight);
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
  await settleSeat(wallet.address);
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
  const { signed, lastValidBlockHeight } = await sign(wallet, [join, ...played]);
  return sendSeat(wallet.address, split.address, signed, lastValidBlockHeight);
}

/**
 * Takes a Player still alone in the Split they opened to another that waits with their Answer free. One approval cancels
 * theirs, whose whole price comes back, and joins the other, so it happens whole or not at all: when both Players press,
 * the second finds their own Split joined, and nothing of theirs moves.
 */
export async function moveSplitWithWallet(
  wallet: AppWallet,
  mine: SplitSummary,
  to: Waiting,
  { client, token }: { client: QueryClient; token: string | undefined },
): Promise<string> {
  await settleSeat(wallet.address);
  const [own, other] = await Promise.all(
    [mine, to.split].map((s) => client.fetchQuery({ ...splitRead(s.address), staleTime: 0 })),
  );
  const match = own && other && waitingMatch(own, wallet.address, [other], Date.now() / 1000);
  if (
    !match ||
    match.answer !== to.answer ||
    match.split.answers[to.answer]?.price !== to.split.answers[to.answer]?.price
  )
    throw new Error(NOT_MOVED);
  const { split, answer } = match;
  const mint = token ?? own.context?.mint;
  const { signed, lastValidBlockHeight } = await sign(wallet, [
    await cancelInstruction(own.address, wallet.address),
    await joinInstruction(split, answer, wallet.address),
    ...(mint ? [seatMemoInstruction({ split: split.address, answer, mint }, wallet.address)] : []),
  ]);
  return sendSeat(wallet.address, split.address, signed, lastValidBlockHeight).catch((error: unknown) => {
    if (error instanceof SeatUnsure) throw new MoveUnsure(error);
    throw definitelyNotLanded(error) && !(error instanceof TransactionExpired) ? new Error(NOT_MOVED) : error;
  });
}

async function sign(wallet: AppWallet, instructions: Instruction[]) {
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(wallet.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await wallet.signTransaction(
    new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))),
  );
  return { signed, lastValidBlockHeight: lifetime.lastValidBlockHeight };
}
