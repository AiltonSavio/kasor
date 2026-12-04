import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Transaction,
  type TransactionSigner,
} from "@solana/kit";
import {
  findAddressLookupTablePda,
  getCreateLookupTableInstruction,
  getExtendLookupTableInstruction,
} from "@solana-program/address-lookup-table";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { findConfigPda, findPoolAuthorityPda, KASOR_PROGRAM_ADDRESS } from "./generated";
import { findPoolTokenAddress } from "./pool";

const ADDRESSES_PER_EXTEND = 20;

export type LookupTables = Record<Address, Address[]>;

/**
 * Instructions that create a lookup table holding `addresses`. Send them in one transaction, then wait
 * one slot: the addresses become usable in the slot after the table was extended.
 */
export async function getCreateLookupTableInstructions(input: {
  authority: TransactionSigner;
  payer: TransactionSigner;
  recentSlot: bigint;
  addresses: Address[];
}): Promise<{ lookupTable: Address; instructions: Instruction[] }> {
  const { authority, payer, recentSlot, addresses } = input;
  const [lookupTable, bump] = await findAddressLookupTablePda({
    authority: authority.address,
    recentSlot,
  });
  const instructions: Instruction[] = [
    getCreateLookupTableInstruction({ address: lookupTable, authority, payer, recentSlot, bump }),
    ...getExtendLookupTableInstructions({ lookupTable, authority, payer, addresses }),
  ];
  return { lookupTable, instructions };
}

/** Instructions that append `addresses` to an existing lookup table, twenty at a time; `authority` is the table's. */
export function getExtendLookupTableInstructions(input: {
  lookupTable: Address;
  authority: TransactionSigner;
  payer: TransactionSigner;
  addresses: Address[];
}): Instruction[] {
  const instructions: Instruction[] = [];
  for (let i = 0; i < input.addresses.length; i += ADDRESSES_PER_EXTEND) {
    instructions.push(
      getExtendLookupTableInstruction({
        address: input.lookupTable,
        authority: input.authority,
        payer: input.payer,
        addresses: input.addresses.slice(i, i + ADDRESSES_PER_EXTEND),
      }),
    );
  }
  return instructions;
}

/** The largest transaction the network accepts, in bytes. */
export const PACKET_LIMIT = 1_232;

/** Thrown by `buildSignedTransaction` before any signature is requested when the transaction is over `PACKET_LIMIT`. */
export class TransactionTooLargeError extends Error {
  constructor(
    readonly size: number,
    readonly limit: number = PACKET_LIMIT,
  ) {
    super(
      `the transaction is ${size} bytes, over the 1,232-byte limit: it will not be accepted; use a lookup table or a shorter Quote memo`,
    );
    this.name = "TransactionTooLargeError";
  }
}

/**
 * A signed version 0 transaction whose accounts are looked up in `lookupTables` where they appear. The serialized size
 * is measured before any signature is requested, and a transaction over `PACKET_LIMIT` throws instead of being signed.
 */
export async function buildSignedTransaction(input: {
  feePayer: TransactionSigner;
  instructions: Instruction[];
  blockhash: { blockhash: Blockhash; lastValidBlockHeight: bigint };
  lookupTables?: LookupTables;
  /** For tests that measure an oversize transaction on purpose: skips the size check. Never set it in production code. */
  skipSizeCheck?: boolean;
}) {
  const { feePayer, instructions, blockhash, lookupTables } = input;
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => (lookupTables ? compressTransactionMessageUsingAddressLookupTables(m, lookupTables) : m),
  );
  if (!input.skipSizeCheck) {
    const size = transactionSize(compileTransaction(message));
    if (size > PACKET_LIMIT) {
      throw new TransactionTooLargeError(size);
    }
  }
  const signed = await signTransactionMessageWithSigners(message);
  if (!input.skipSizeCheck) {
    const size = transactionSize(signed);
    if (size > PACKET_LIMIT) {
      throw new TransactionTooLargeError(size);
    }
  }
  return signed;
}

/** Size in bytes of a transaction on the wire; the packet limit is 1,232. */
export function transactionSize(transaction: Transaction): number {
  return getTransactionEncoder().getSizeFromValue(transaction);
}

/**
 * The instructions of a compiled transaction, with the accounts it looks up resolved against `lookupTables`. A table the
 * transaction names and the caller did not give is an error.
 */
export function transactionInstructions(
  transaction: Pick<Transaction, "messageBytes">,
  lookupTables: LookupTables = {},
): Instruction[] {
  const compiled = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  return [
    ...decompileTransactionMessage(compiled, { addressesByLookupTableAddress: lookupTables }).instructions,
  ];
}

const PROGRAMS = {
  computeBudget: "ComputeBudget111111111111111111111111111111",
  ed25519: "Ed25519SigVerify111111111111111111111111111",
  instructionsSysvar: "Sysvar1nstructions1111111111111111111111111",
  memo: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  mplCore: "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d",
  ccBuyback: "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF",
  associatedToken: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  system: "11111111111111111111111111111111",
} as const;

/**
 * Every address the Draw and Settle transactions carry unchanged: our program and its Config, the Pool, the
 * programs and accounts of Collector Crypt's buyback, and the system programs. Per-Card and per-Player
 * accounts are not here; they travel in the transaction. `extra` adds the venue's repeated accounts.
 */
export async function getLookupTableAddresses(input: {
  usdcMint: Address;
  ccPolicy: Address;
  laneTreasury: Address;
  rentVault: Address;
  collection: Address;
  /** Addresses of the perp venue's order that every Draw repeats, such as Jupiter's program and pool accounts. */
  extra?: Address[];
  programAddress?: Address;
}): Promise<Address[]> {
  const programAddress = input.programAddress ?? KASOR_PROGRAM_ADDRESS;
  const [[config], [poolAuthority]] = await Promise.all([
    findConfigPda({ programAddress }),
    findPoolAuthorityPda({ programAddress }),
  ]);
  const poolToken = await findPoolTokenAddress(input.usdcMint, programAddress);
  return [
    programAddress,
    config,
    poolAuthority,
    poolToken,
    input.usdcMint,
    input.ccPolicy,
    input.laneTreasury,
    input.rentVault,
    input.collection,
    TOKEN_PROGRAM_ADDRESS,
    ...Object.values(PROGRAMS),
    ...(input.extra ?? []),
  ].map((a) => address(a));
}
