import { getPayPackInstruction, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  type Address,
  address,
  type Blockhash,
  createNoopSigner,
  getCompiledTransactionMessageEncoder,
  type Transaction,
  type TransactionMessageBytes,
} from "@solana/kit";

const BUDGET = address("ComputeBudget111111111111111111111111111111");
const VERIFY = address("Ed25519SigVerify111111111111111111111111111");
const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const SYSVAR = address("Sysvar1nstructions1111111111111111111111111");

type SharedAccounts = {
  config: Address;
  splitConfig: Address;
  reimburseAuthority: Address;
  reimbursePool: Address;
  ccTreasury: Address;
  usdcMint: Address;
};
type PayPackAccounts = SharedAccounts & { split: Address; escrow: Address; reserve: Address };

/** The first eight entries of the deployed Pack Split table, in creation order. */
export const sharedAddresses = (a: SharedAccounts): Address[] => [
  a.config,
  a.splitConfig,
  a.reimburseAuthority,
  a.reimbursePool,
  a.ccTreasury,
  a.usdcMint,
  TOKEN_PROGRAM_ADDRESS,
  SYSVAR,
];

function verification(wire: Uint8Array) {
  if (wire[0] !== 2) throw new Error("A pack transaction has exactly two signers.");
  const signature = wire.subarray(1, 65);
  const message = wire.subarray(1 + 2 * 64);
  // The fee payer is the first key after the three-byte header and one-byte key count.
  const payer = message.subarray(4, 36);
  if (payer.length !== 32) throw new Error("Invalid public key input");
  // Ed25519 verifies one signature. All three offsets refer to this instruction (0xffff).
  const header = Buffer.alloc(16);
  const here = 0xffff;
  [1, 48, here, 16, here, 112, message.length, here].forEach((n, i) => {
    header.writeUInt16LE(n, i * 2);
  });
  return Buffer.concat([header, payer, signature, message]);
}

export function payPackTransaction(input: {
  ccTransaction: Uint8Array;
  memo: string;
  program: Address;
  server: Address;
  feePayer: Address;
  accounts: PayPackAccounts;
  expiry: number;
  lookupTable: Address;
  recentBlockhash: Blockhash;
}): Transaction {
  const { accounts: a, server, feePayer } = input;
  const pay = getPayPackInstruction(
    { ...a, server: createNoopSigner(server), expiry: input.expiry },
    { programAddress: input.program },
  );
  const budget = Buffer.alloc(5);
  budget[0] = 2; // SetComputeUnitLimit
  budget.writeUInt32LE(400_000, 1);

  // The signed v0 message uses first appearance within each role. Kit's high-level compiler sorts by address.
  const signers = server === feePayer ? [feePayer] : [feePayer, server];
  const programs = [BUDGET, VERIFY, MEMO, pay.programAddress];
  const staticAccounts = [...signers, a.split, a.escrow, a.reserve, ...programs];
  const table = sharedAddresses(a);
  const writableIndexes = [1, 3, 4];
  const readonlyIndexes = [0, 2, 5, 6, 7];
  const keys = [...staticAccounts, ...[...writableIndexes, ...readonlyIndexes].map((i) => table[i])];
  const messageBytes = getCompiledTransactionMessageEncoder().encode({
    version: 0,
    lifetimeToken: input.recentBlockhash,
    header: {
      numSignerAccounts: signers.length,
      numReadonlySignerAccounts: signers.length - 1,
      numReadonlyNonSignerAccounts: programs.length,
    },
    staticAccounts,
    addressTableLookups: [{ lookupTableAddress: input.lookupTable, writableIndexes, readonlyIndexes }],
    instructions: [
      { programAddressIndex: keys.indexOf(BUDGET), data: budget },
      { programAddressIndex: keys.indexOf(VERIFY), data: verification(input.ccTransaction) },
      { programAddressIndex: keys.indexOf(MEMO), data: Buffer.from(input.memo) },
      {
        programAddressIndex: keys.indexOf(pay.programAddress),
        accountIndices: pay.accounts.map((meta) => keys.indexOf(meta.address)),
        data: pay.data,
      },
    ],
  }) as TransactionMessageBytes;
  return { messageBytes, signatures: Object.fromEntries(signers.map((s) => [s, null])) };
}
