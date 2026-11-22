import { type Address, address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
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

const UPGRADEABLE_LOADER = address("BPFLoaderUpgradeab1e11111111111111111111111");

/** The ProgramData account of an upgradeable program; `initialize` reads its upgrade authority. */
export async function findProgramDataAddress(
  programAddress: Address = CARD_MARGIN_PROGRAM_ADDRESS,
): Promise<Address> {
  const [programData] = await getProgramDerivedAddress({
    programAddress: UPGRADEABLE_LOADER,
    seeds: [getAddressEncoder().encode(programAddress)],
  });
  return programData;
}

/** The Loan (`"loan"`) or Custody (`"custody"`) address of a Card. */
export async function findCardMarginPda(
  kind: "loan" | "custody",
  card: Address,
  programAddress: Address = CARD_MARGIN_PROGRAM_ADDRESS,
) {
  return getProgramDerivedAddress({
    programAddress,
    seeds: [kind, getAddressEncoder().encode(card)],
  });
}

/** The Claim authority of a Player: the PDA that owns the account where a stranger's Settle credits the Player. */
export async function findClaimAuthorityAddress(
  player: Address,
  programAddress: Address = CARD_MARGIN_PROGRAM_ADDRESS,
): Promise<Address> {
  const [claimAuthority] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["claim", getAddressEncoder().encode(player)],
  });
  return claimAuthority;
}

/** The Player's Claim account: the associated USDC account of their Claim authority. */
export async function findClaimTokenAddress(
  player: Address,
  usdcMint: Address,
  programAddress: Address = CARD_MARGIN_PROGRAM_ADDRESS,
): Promise<Address> {
  const [claimToken] = await findAssociatedTokenPda({
    owner: await findClaimAuthorityAddress(player, programAddress),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: usdcMint,
  });
  return claimToken;
}
