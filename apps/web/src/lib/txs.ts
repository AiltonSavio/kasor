import {
  findCustodyPda,
  getDepositCardInstructionAsync,
  getReclaimUndrawnInstruction,
} from "@card-margin/sdk";
import {
  type Address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { rpc, sendAndConfirm } from "./chain";
import { COLLECTION } from "./config";
import { fetchLoanForCard } from "./loans";
import type { AppWallet } from "./wallet/types";

export async function unsignedTransaction(
  payer: Address,
  instructions: Instruction[],
  lookupTables?: Record<Address, Address[]>,
): Promise<Uint8Array> {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => (lookupTables ? compressTransactionMessageUsingAddressLookupTables(m, lookupTables) : m),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

/** First approval: `deposit_card` moves the Card into its Custody and opens the Loan with nothing owed. */
export async function deposit(wallet: AppWallet, card: Address): Promise<string> {
  const instruction = await getDepositCardInstructionAsync({
    player: createNoopSigner(wallet.address),
    card,
    collection: COLLECTION,
  });
  const signed = await wallet.signTransaction(await unsignedTransaction(wallet.address, [instruction]));
  return sendAndConfirm(signed);
}

/**
 * The `reclaim` instruction for a Loan that was never drawn: no Config and no USDC accounts, so it keeps working while the
 * Config is being migrated. Simulated against the program devnet runs today (scripts/sim-reclaim-undrawn.ts): it succeeds.
 */
export function undrawnReclaimInstruction(player: Address, card: Address, expectedLoanNumber: bigint) {
  return getReclaimUndrawnInstruction({
    expectedLoanNumber,
    player: createNoopSigner(player),
    card,
    collection: COLLECTION,
  });
}

/** `reclaim` for a Loan that was never drawn: the Card comes back and nothing is paid. */
export async function reclaimUndrawn(wallet: AppWallet, card: Address): Promise<string> {
  const loan = await fetchLoanForCard(card);
  if (!loan) throw new Error("This Card has no Loan to take back.");
  const instruction = await undrawnReclaimInstruction(wallet.address, card, loan.loanNumber);
  const signed = await wallet.signTransaction(await unsignedTransaction(wallet.address, [instruction]));
  return sendAndConfirm(signed);
}

export async function custodyOf(card: Address): Promise<Address> {
  const [custody] = await findCustodyPda({ card });
  return custody;
}
