import type { Address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { CARD_MARGIN_PROGRAM_ADDRESS, findPoolAuthorityPda } from "./generated";

/** The Pool's USDC token account: the associated token account of the Pool authority. */
export async function findPoolTokenAddress(
  usdcMint: Address,
  programAddress: Address = CARD_MARGIN_PROGRAM_ADDRESS,
): Promise<Address> {
  const [poolAuthority] = await findPoolAuthorityPda({ programAddress });
  const [poolToken] = await findAssociatedTokenPda({
    owner: poolAuthority,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: usdcMint,
  });
  return poolToken;
}
