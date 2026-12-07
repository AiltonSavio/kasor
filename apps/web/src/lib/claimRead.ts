import { findClaimTokenAddress } from "@kasor/sdk";
import type { Address, Signature } from "@solana/kit";
import { fromBase64, rpc, tokenAccountAmount } from "./chain";
import { USDC_MINT } from "./config";

export async function readClaimBalance(player: Address): Promise<bigint> {
  const claimToken = await findClaimTokenAddress(player, USDC_MINT);
  const { value } = await rpc
    .getAccountInfo(claimToken, { commitment: "confirmed", encoding: "base64" })
    .send();
  return value ? tokenAccountAmount(fromBase64(value.data[0])) : 0n;
}

type TokenBalance = { mint: string; owner?: string; uiTokenAmount: { amount: string } };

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
