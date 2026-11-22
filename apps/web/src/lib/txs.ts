import { findCustodyPda, getDepositCardInstructionAsync, getReclaimInstructionAsync } from "@card-margin/sdk";
import {
  type Address,
  appendTransactionMessageInstructions,
  compileTransaction,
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
import type { AppWallet } from "./wallet/types";

async function unsignedTransaction(payer: Address, instructions: Instruction[]): Promise<Uint8Array> {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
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

/** `reclaim` for a Loan that was never drawn: the Card comes back and nothing is paid. */
export async function reclaimUndrawn(wallet: AppWallet, card: Address): Promise<string> {
  const instruction = await getReclaimInstructionAsync({
    player: createNoopSigner(wallet.address),
    card,
    collection: COLLECTION,
  });
  const signed = await wallet.signTransaction(await unsignedTransaction(wallet.address, [instruction]));
  return sendAndConfirm(signed);
}

export async function custodyOf(card: Address): Promise<Address> {
  const [custody] = await findCustodyPda({ card });
  return custody;
}
