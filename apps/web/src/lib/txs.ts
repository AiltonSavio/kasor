import { findCustodyPda } from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { rpc, sendAndConfirm } from "./chain";
import type { CardStandard } from "./loans";
import { depositInstructions } from "./standardTx";
import type { AppWallet } from "./wallet/types";

export const MAX_TRANSACTION_BYTES = 1_232;

export class TransactionTooLarge extends Error {
  /** `withoutTable`: why our lookup table could not be loaded, when the transaction would have gone out on it. */
  constructor(readonly withoutTable?: Error) {
    super("This transaction is too large to send, so nothing was signed. Try again in a moment.");
    this.name = "TransactionTooLarge";
  }
}

export function assertFits(bytes: Uint8Array): Uint8Array {
  if (bytes.length > MAX_TRANSACTION_BYTES) throw new TransactionTooLarge();
  return bytes;
}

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
  return assertFits(new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))));
}

export async function deposit(
  wallet: AppWallet,
  card: Address,
  target: { standard: CardStandard | "unsupported"; ruleSet: Address | null },
): Promise<string> {
  const instructions = await depositInstructions({ ...target, player: address(wallet.address), card });
  const signed = await wallet.signTransaction(await unsignedTransaction(wallet.address, instructions));
  return sendAndConfirm(signed);
}

export async function custodyOf(card: Address): Promise<Address> {
  const [custody] = await findCustodyPda({ card });
  return custody;
}
