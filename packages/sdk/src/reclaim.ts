import { AccountRole, type Address, type TransactionSigner } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { CARD_MARGIN_PROGRAM_ADDRESS, findConfigPda, getReclaimInstructionAsync } from "./generated";
import { findPoolTokenAddress } from "./pool";

/**
 * `reclaim` for a drawn Loan: the Player's USDC account pays principal plus fee into the Pool and the Card comes
 * back. The Player must hold the debt in that account. For a Loan that was never drawn, call
 * `getReclaimUndrawnInstruction` instead: it needs no USDC accounts and no Config.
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

/**
 * `reclaim` for a Loan that was never drawn: no USDC accounts and no Config. The program's own address in the Config's
 * slot means "not passed", so the Reclaim works even on a Config that has not been migrated yet.
 */
export async function getReclaimUndrawnInstruction(input: {
  player: TransactionSigner;
  card: Address;
  collection: Address;
  expectedLoanNumber: bigint;
}) {
  const instruction = await getReclaimInstructionAsync({ ...input, config: CARD_MARGIN_PROGRAM_ADDRESS });
  // The slot holds the program's own address, which a transaction cannot carry as a writable account.
  return {
    ...instruction,
    accounts: instruction.accounts.map((meta) =>
      meta.address === CARD_MARGIN_PROGRAM_ADDRESS ? { ...meta, role: AccountRole.READONLY } : meta,
    ),
  } as typeof instruction;
}
