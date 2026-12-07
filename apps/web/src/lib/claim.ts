import { findAssociatedTokenPda, getClaimToWalletInstruction, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstructionAsync } from "@solana-program/token";
import { rpc, sendAndConfirm } from "./chain";
import { USDC_MINT } from "./config";
import type { AppWallet } from "./wallet/types";

export async function collectClaim(wallet: AppWallet): Promise<string> {
  const player = createNoopSigner(wallet.address);
  const [destination] = await findAssociatedTokenPda({
    owner: wallet.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  const createAccount = await getCreateAssociatedTokenIdempotentInstructionAsync({
    payer: player,
    owner: wallet.address,
    mint: USDC_MINT,
  });
  const claim = await getClaimToWalletInstruction({ player, destination, usdcMint: USDC_MINT });
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(wallet.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions([createAccount, claim], m),
  );
  const signed = await wallet.signTransaction(
    new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))),
  );
  return sendAndConfirm(signed);
}
