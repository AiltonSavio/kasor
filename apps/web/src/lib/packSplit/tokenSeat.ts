import { findAssociatedTokenPda, getJoinSplitInstructionAsync, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { rpc } from "@/lib/chain";
import { USDC_MINT } from "@/lib/config";
import { loadLookupTables, TABLE_UNREADABLE } from "@/lib/lookupTable";
import { fitSwap } from "@/lib/swapFit";
import { COMPUTE_BUDGET, type SwapQuote, SwapRefused, swapInstructions } from "@/lib/tokenSwap";
import { assertFits } from "@/lib/txs";
import type { SplitSummary } from "./types";

/** What `join_split` is budgeted beside the swap's own measured units: a USDC transfer and the split's record. */
export const JOIN_SPLIT_UNITS = 60_000;

type Lifetime = Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0];

function budget(tag: 2 | 3, value: bigint): Instruction {
  const data = new Uint8Array(tag === 2 ? 5 : 9);
  const view = new DataView(data.buffer);
  data[0] = tag;
  if (tag === 2) view.setUint32(1, Number(value), true);
  else view.setBigUint64(1, value, true);
  return { programAddress: address(COMPUTE_BUDGET), data };
}

const latest = async (): Promise<Lifetime> =>
  (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;

export async function joinInstruction(split: SplitSummary, answer: number, player: Address) {
  const price = split.answers[answer]?.price;
  if (price === undefined) throw new Error("This split has no such answer.");
  const at = address(split.address);
  const ata = async (owner: Address) =>
    (await findAssociatedTokenPda({ owner, mint: USDC_MINT, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
  return getJoinSplitInstructionAsync({
    player: createNoopSigner(player),
    split: at,
    escrow: await ata(at),
    playerToken: await ata(player),
    usdcMint: USDC_MINT,
    answer,
    price: BigInt(price),
  });
}

/**
 * One transaction for a member's seat paid with a token: Jupiter's swap into the answer's USDC price, then `join_split`, which
 * takes that USDC from the Player's own account. Throws `TransactionTooLarge` when the route makes it too large to send.
 */
export async function swapSeatBytes(
  input: { split: SplitSummary; answer: number; player: Address; quote: SwapQuote },
  deps: {
    swap: typeof swapInstructions;
    tables: typeof loadLookupTables;
    blockhash: () => Promise<Lifetime>;
  } = { swap: swapInstructions, tables: loadLookupTables, blockhash: latest },
): Promise<Uint8Array> {
  const join = await joinInstruction(input.split, input.answer, input.player);
  const swap = await deps.swap(input.quote, input.player);
  const tables = await deps.tables(swap.tables).catch((error: unknown) => {
    throw new SwapRefused(error instanceof Error ? error.message : TABLE_UNREADABLE);
  });
  const units = swap.computeUnits + JOIN_SPLIT_UNITS;
  const microLamports = (swap.unitPrice * BigInt(swap.computeUnits)) / BigInt(units);
  const lifetime = await deps.blockhash();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(input.player, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) =>
      appendTransactionMessageInstructions(
        [budget(2, BigInt(units)), budget(3, microLamports), ...swap.instructions, join],
        m,
      ),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, tables),
  );
  return assertFits(new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))));
}

/**
 * The route a member's token seat is quoted on: Jupiter is asked again with fewer accounts until the swap and the seat fit
 * one transaction, so the quote the Player sees is the one they sign.
 */
export async function fitSeatQuote(
  input: { split: SplitSummary; answer: number; player: Address },
  deps: {
    quote: (maxAccounts: number) => Promise<SwapQuote>;
    build?: (quote: SwapQuote) => Promise<Uint8Array>;
  },
): Promise<SwapQuote> {
  const build = deps.build ?? ((quote: SwapQuote) => swapSeatBytes({ ...input, quote }));
  return (await fitSwap("the seat", { quote: deps.quote, build })).quote;
}

/** The seat's one transaction on a fresh blockhash, from the quote that was fitted and shown. */
export async function seatTransaction(
  input: { split: SplitSummary; answer: number; player: Address; quote: SwapQuote },
  blockhash: () => Promise<Lifetime> = latest,
): Promise<{ bytes: Uint8Array; lastValidBlockHeight: bigint }> {
  const lifetime = await blockhash();
  const bytes = await swapSeatBytes(input, {
    swap: swapInstructions,
    tables: loadLookupTables,
    blockhash: async () => lifetime,
  });
  return { bytes, lastValidBlockHeight: lifetime.lastValidBlockHeight };
}
