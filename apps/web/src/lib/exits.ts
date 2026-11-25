import type { CollectorCryptSettleQuote } from "@card-margin/sdk";
import { policyRentDestination } from "@card-margin/sdk";
import { type Address, address, createNoopSigner } from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { fromBase64, rpc, sendAndConfirm } from "./chain";
import { USDC_MINT } from "./config";
import { requestCustodyQuote } from "./draw";
import type { OpenLoan } from "./loans";
import { loadPnftLookupTable, loadSettleLookupTable } from "./lookupTable";
import { readRuleSet } from "./pnftCards";
import { POLICY_UNREADABLE, reclaimInstructions, settleInstructions } from "./standardTx";
import { unsignedTransaction } from "./txs";
import type { AppWallet } from "./wallet/types";

/** Collector Crypt's policy account on devnet and mainnet. */
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");

/** The rule set an exit passes: the one a pNFT's Metadata names right now; nothing for a Core Card. */
const ruleSetFor = (loan: OpenLoan) =>
  loan.standard === "pnft" ? readRuleSet(loan.card) : Promise.resolve(null);

/** Reclaim: the Player's USDC pays principal plus fee into the Pool and the exact Card comes back. */
export async function reclaimWithDebt(wallet: AppWallet, loan: OpenLoan): Promise<string> {
  const instructions = await reclaimInstructions({
    loan,
    player: address(wallet.address),
    ruleSet: await ruleSetFor(loan),
  });
  return sendAndConfirm(
    await wallet.signTransaction(await unsignedTransaction(wallet.address, instructions)),
  );
}

/** Where Collector Crypt's policy says the closed token account's rent goes, read as the policy stands now. */
export async function currentRentDestination(): Promise<Address> {
  const { value } = await rpc.getAccountInfo(POLICY, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value) throw new Error(POLICY_UNREADABLE);
  try {
    return policyRentDestination(fromBase64(value.data[0]));
  } catch {
    throw new Error(POLICY_UNREADABLE);
  }
}

/**
 * Give up the Card: the Player's own Settle. A fresh Quote naming the Custody is fetched, the Player's USDC account is
 * created if missing, and the Player's share is paid straight to it. The Player is the caller and, for a pNFT, the payer.
 * Returns the signature and the Quote's price.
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
  const pnft = loan.standard === "pnft";
  const settle = await settleInstructions({
    loan,
    player: address(wallet.address),
    ruleSet: await ruleSetFor(loan),
    policy: POLICY,
    rentDestination: pnft ? await currentRentDestination() : undefined,
    playerDestination: destination as Address,
    quote,
  });
  const tables = pnft ? await loadPnftLookupTable() : await loadSettleLookupTable();
  const bytes = await unsignedTransaction(wallet.address, [createAccount, ...settle], tables);
  const signature = await sendAndConfirm(await wallet.signTransaction(bytes));
  return { signature, price: BigInt(quote.price) };
}
