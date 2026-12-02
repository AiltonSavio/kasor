import { findCustodyPda, getReclaimUndrawnInstruction } from "@card-margin/sdk";
import {
  type Address,
  address,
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
import { type CardStandard, fetchLoanForCard, type OpenLoan } from "./loans";
import { loadPnftLookupTable } from "./lookupTable";
import { buildForRuleSet } from "./ruleSet";
import { depositInstructions, reclaimInstructions } from "./standardTx";
import type { AppWallet } from "./wallet/types";

/** The largest transaction the network carries, in bytes. */
export const MAX_TRANSACTION_BYTES = 1_232;

/** A transaction over the packet limit: nothing was signed. A caller can build it again on a lookup table. */
export class TransactionTooLarge extends Error {
  constructor() {
    super("This transaction is too large to send, so nothing was signed. Try again in a moment.");
    this.name = "TransactionTooLarge";
  }
}

/** A transaction that does not fit is refused here, before a wallet is asked to sign what could never be sent. */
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

/**
 * An exit's transaction for a Loan. A legacy NFT's Reclaim is built without a lookup table first, so an unreachable table never
 * stops one that fits, and again on our pNFT table when it does not; every other standard is built as the caller gives it.
 */
export async function exitTransaction(
  loan: Pick<OpenLoan, "standard">,
  payer: Address,
  instructions: Instruction[],
  tables: () => Promise<Record<Address, Address[]>> = loadPnftLookupTable,
): Promise<Uint8Array> {
  if (loan.standard !== "legacy") return unsignedTransaction(payer, instructions);
  try {
    return await unsignedTransaction(payer, instructions);
  } catch (error) {
    if (!(error instanceof TransactionTooLarge)) throw error;
    return unsignedTransaction(payer, instructions, await tables());
  }
}

/** First approval: the Deposit moves the Card into its Custody and opens the Loan with nothing owed. */
export async function deposit(
  wallet: AppWallet,
  card: Address,
  target: { standard: CardStandard | "unsupported"; ruleSet: Address | null },
): Promise<string> {
  const instructions = await depositInstructions({ ...target, player: address(wallet.address), card });
  const signed = await wallet.signTransaction(await unsignedTransaction(wallet.address, instructions));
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

/** Take back a Card that was never drawn against: the Card returns and nothing is paid. */
export async function reclaimUndrawn(wallet: AppWallet, card: Address): Promise<string> {
  const loan = await fetchLoanForCard(card);
  if (!loan) throw new Error("This Card has no Loan to take back.");
  const build = async (ruleSet: Address | null) =>
    exitTransaction(
      loan,
      wallet.address,
      await reclaimInstructions({ loan, player: address(wallet.address), ruleSet }),
    );
  const bytes = loan.standard === "pnft" ? await buildForRuleSet(card, build) : await build(null);
  return sendAndConfirm(await wallet.signTransaction(bytes));
}

export async function custodyOf(card: Address): Promise<Address> {
  const [custody] = await findCustodyPda({ card });
  return custody;
}
