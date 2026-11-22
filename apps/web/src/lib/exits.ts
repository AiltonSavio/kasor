import {
  type CollectorCryptSettleQuote,
  getReclaimWithDebtInstruction,
  getSettleInstructions,
} from "@card-margin/sdk";
import { type Address, address, createNoopSigner } from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { sendAndConfirm } from "./chain";
import { COLLECTION, USDC_MINT } from "./config";
import { requestCustodyQuote } from "./draw";
import type { OpenLoan } from "./loans";
import { loadSettleLookupTable } from "./lookupTable";
import { unsignedTransaction } from "./txs";
import type { AppWallet } from "./wallet/types";

/** Collector Crypt's policy account on devnet and mainnet. */
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");

/** Reclaim: the Player's USDC pays principal plus fee into the Pool and the exact Card comes back. */
export async function reclaimWithDebt(wallet: AppWallet, loan: OpenLoan): Promise<string> {
  const instruction = await getReclaimWithDebtInstruction({
    player: createNoopSigner(wallet.address),
    card: loan.card,
    collection: COLLECTION,
    usdcMint: USDC_MINT,
    expectedLoanNumber: loan.loanNumber,
  });
  return sendAndConfirm(
    await wallet.signTransaction(await unsignedTransaction(wallet.address, [instruction])),
  );
}

/**
 * Give up the Card: the Player's own Settle. A fresh Quote naming the Custody is fetched, the Player's USDC account is
 * created if missing, and the Player's share is paid straight to it. Returns the signature and the Quote's price.
 */
export async function playerSettle(
  wallet: AppWallet,
  loan: OpenLoan,
): Promise<{ signature: string; price: bigint }> {
  const quote = (await requestCustodyQuote(loan.card)) as unknown as CollectorCryptSettleQuote;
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
  const settle = await getSettleInstructions({
    caller: player,
    player: wallet.address,
    card: loan.card,
    collection: COLLECTION,
    ccPolicy: POLICY,
    usdcMint: USDC_MINT,
    expectedLoanNumber: loan.loanNumber,
    playerDestination: destination as Address,
    quote,
  });
  const tables = await loadSettleLookupTable();
  const bytes = await unsignedTransaction(wallet.address, [createAccount, ...settle], tables);
  const signature = await sendAndConfirm(await wallet.signTransaction(bytes));
  return { signature, price: BigInt(quote.price) };
}
