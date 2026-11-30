import { findClaimTokenAddress, getClaimToWalletInstruction } from "@card-margin/sdk";
import {
  type Address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  type Signature,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { fromBase64, rpc, sendAndConfirm, tokenAccountAmount } from "./chain";
import { USDC_MINT } from "./config";
import type { AppWallet } from "./wallet/types";

/** What a stranger's Settle credited to this Player, waiting to be collected. 0 when the account does not exist. */
export async function readClaimBalance(player: Address): Promise<bigint> {
  const claimToken = await findClaimTokenAddress(player, USDC_MINT);
  const { value } = await rpc
    .getAccountInfo(claimToken, { commitment: "confirmed", encoding: "base64" })
    .send();
  return value ? tokenAccountAmount(fromBase64(value.data[0])) : 0n;
}

type TokenBalance = { mint: string; owner?: string; uiTokenAmount: { amount: string } };

/** What a wallet's USDC changed by in one transaction, from the balances the transaction itself records. */
export function usdcChange(
  meta: {
    preTokenBalances?: readonly TokenBalance[] | null;
    postTokenBalances?: readonly TokenBalance[] | null;
  },
  owner: string,
  mint: string = USDC_MINT,
): bigint | undefined {
  const { preTokenBalances: before, postTokenBalances: after } = meta;
  if (!before || !after?.some((row) => row.mint === mint && row.owner === owner)) return undefined;
  if ([...before, ...after].some((row) => row.mint === mint && !row.owner)) return undefined;
  const total = (list: readonly TokenBalance[]) =>
    list
      .filter((b) => b.mint === mint && b.owner === owner)
      .reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);
  return total(after) - total(before);
}

/**
 * What a sale or Collect paid into the wallet, read from the confirmed transaction. The balance read before the Collect can be short
 * of it (another sale may have credited the Claim account in between), and the receipt must say what moved. Undefined when
 * the transaction cannot be read.
 */
export async function readWalletPayout(signature: string, owner: Address): Promise<bigint | undefined> {
  try {
    const tx = await rpc
      .getTransaction(signature as Signature, {
        maxSupportedTransactionVersion: 0,
        encoding: "json",
        commitment: "confirmed",
      })
      .send();
    return tx?.meta && !tx.meta.err ? usdcChange(tx.meta, owner) : undefined;
  } catch {
    return undefined;
  }
}

/** Collect: creates the Player's USDC account if it is missing, then `claim` moves the whole balance into it. */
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
