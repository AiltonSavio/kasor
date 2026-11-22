import type { Address, TransactionSigner } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { findConfigPda, getReclaimInstructionAsync } from "./generated";
import { findPoolTokenAddress } from "./pool";

/**
 * `reclaim` for a drawn Loan: the Player's USDC account pays principal plus fee into the Pool and the Card comes
 * back. The Player must hold the debt in that account. For a Loan that was never drawn, call
 * `getReclaimInstructionAsync` without the USDC accounts instead.
 */
export async function getReclaimWithDebtInstruction(input: {
  player: TransactionSigner;
  card: Address;
  collection: Address;
  usdcMint: Address;
  /** The Loan number the Player saw; `reclaim` refuses a Loan with another number. */
  expectedLoanNumber: bigint;
}) {
  const [config] = await findConfigPda();
  const [playerToken] = await findAssociatedTokenPda({
    owner: input.player.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  return getReclaimInstructionAsync({
    player: input.player,
    card: input.card,
    collection: input.collection,
    config,
    poolToken: await findPoolTokenAddress(input.usdcMint),
    playerToken,
    usdcMint: input.usdcMint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    expectedLoanNumber: input.expectedLoanNumber,
  });
}

/** `reclaim` for a Loan that was never drawn: no USDC accounts are needed. */
export function getReclaimUndrawnInstruction(input: {
  player: TransactionSigner;
  card: Address;
  collection: Address;
  expectedLoanNumber: bigint;
}) {
  return getReclaimInstructionAsync(input);
}
