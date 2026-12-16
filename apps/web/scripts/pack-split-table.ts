import {
  findAssociatedTokenPda,
  findConfigPda,
  findReimburseAuthorityPda,
  findSplitConfigPda,
  getCreateLookupTableInstructions,
  TOKEN_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { type Address, address, type KeyPairSigner } from "@solana/kit";
import { sharedAddresses } from "../src/server/packSplit/payPack";

export const devnetUsdcMint = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");

export async function splitTableAddresses(ccTreasury: Address, usdcMint: Address) {
  const [reimburseAuthority] = await findReimburseAuthorityPda();
  const [reimbursePool] = await findAssociatedTokenPda({
    owner: reimburseAuthority,
    mint: usdcMint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return sharedAddresses({
    config: (await findConfigPda())[0],
    splitConfig: (await findSplitConfigPda())[0],
    reimburseAuthority,
    reimbursePool,
    ccTreasury,
    usdcMint,
  });
}

export async function splitTable(server: KeyPairSigner, ccTreasury: Address, recentSlot: bigint) {
  return getCreateLookupTableInstructions({
    authority: server,
    payer: server,
    recentSlot,
    addresses: await splitTableAddresses(ccTreasury, devnetUsdcMint),
  });
}
