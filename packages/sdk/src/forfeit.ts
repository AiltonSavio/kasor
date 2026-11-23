import type { Address, TransactionSigner } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { getForfeitInstructionAsync } from "./generated";
import { findCardMarginPda, findClaimTokenAddress } from "./pool";

/** The constants of terms version 3; changing one means version 4. */
export const STANDARD_WINDOW_SECS = 259_200n;
export const GRACE_SECS = 604_800n;

const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;

function checkedI64(value: bigint, what: string): bigint {
  if (value < I64_MIN || value > I64_MAX) {
    throw new Error(`${what} does not fit a signed 64-bit time`);
  }
  return value;
}

/**
 * When a Loan can be forfeited: the Grace Period after the later of the window end and 72 hours after the Draw. Refuses
 * an opening time that does not fit a signed 64-bit integer, as the program does.
 */
export function forfeitStart(windowEnd: bigint, drawnAt: bigint): bigint {
  const standardEnd = checkedI64(drawnAt + STANDARD_WINDOW_SECS, "The end of the standard window");
  const later = windowEnd > standardEnd ? windowEnd : standardEnd;
  return checkedI64(later + GRACE_SECS, "The forfeiture opening time");
}

/**
 * `forfeit`: anyone may call it once `forfeitStart` has passed. The Card goes to `treasury`, which must be the Treasury
 * named in the Config, never to the caller; no USDC moves from the caller.
 */
export async function getForfeitLoanInstruction(input: {
  caller: TransactionSigner;
  player: Address;
  card: Address;
  collection: Address;
  treasury: Address;
  usdcMint: Address;
  expectedLoanNumber: bigint;
}) {
  const [custody] = await findCardMarginPda("custody", input.card);
  const [custodyToken] = await findAssociatedTokenPda({
    owner: custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  return getForfeitInstructionAsync({
    caller: input.caller,
    player: input.player,
    card: input.card,
    collection: input.collection,
    treasury: input.treasury,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    custodyToken,
    usdcMint: input.usdcMint,
    expectedLoanNumber: input.expectedLoanNumber,
  });
}
