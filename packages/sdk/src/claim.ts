import type { Address, TransactionSigner } from "@solana/kit";
import { getClaimInstructionAsync } from "./generated";
import { findClaimTokenAddress } from "./pool";

/**
 * Moves everything in the Player's Claim account to `destination`, a USDC account the Player owns. A stranger's
 * Settle credits that Claim account; the Claim account stays open afterwards.
 */
export async function getClaimToWalletInstruction(input: {
  player: TransactionSigner;
  destination: Address;
  usdcMint: Address;
}) {
  return getClaimInstructionAsync({
    player: input.player,
    claimToken: await findClaimTokenAddress(input.player.address, input.usdcMint),
    destination: input.destination,
    usdcMint: input.usdcMint,
  });
}
