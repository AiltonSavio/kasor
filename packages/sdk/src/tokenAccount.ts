import { type Address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";

/**
 * Token account addresses, derived here rather than through `@solana-program/token`: that client defines every
 * instruction when it loads, and with them the transaction builders, which a screen that only reads does not need.
 */
export const TOKEN_PROGRAM_ADDRESS =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address<"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA">;
export const ASSOCIATED_TOKEN_PROGRAM_ADDRESS =
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address<"ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL">;

export function findAssociatedTokenPda(seeds: { owner: Address; tokenProgram: Address; mint: Address }) {
  const encoder = getAddressEncoder();
  return getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    seeds: [encoder.encode(seeds.owner), encoder.encode(seeds.tokenProgram), encoder.encode(seeds.mint)],
  });
}
