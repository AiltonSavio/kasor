// The pack payment of a Pack Split (ticket 77, ADR 0007): Collector Crypt's own signed pack message, verified by the
// Ed25519 program; the pack's memo; then our `pay_pack`, which pays the pot to Collector Crypt's treasury and backs it with
// a reserve from Kasor's reimbursement pool. Kasor's server signs it, and a fee payer pays for it.
import { createHash } from "node:crypto";
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Ed25519Program,
  PublicKey,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const SIGNATURE_BYTES = 64;

/** The accounts `pay_pack` names. `split`, `escrow` and `reserve` are the split's own; the rest are shared by every split. */
export type PayPackAccounts = {
  config: PublicKey;
  splitConfig: PublicKey;
  split: PublicKey;
  escrow: PublicKey;
  reserve: PublicKey;
  /** The PDA `["reimburse_pool"]` that signs for Kasor's reimbursement pool. */
  reimburseAuthority: PublicKey;
  /** Kasor's reimbursement pool: a program-owned USDC account the program draws each split's reserve from. */
  reimbursePool: PublicKey;
  ccTreasury: PublicKey;
  usdcMint: PublicKey;
};

/** The accounts every split's payment shares, kept in one lookup table so the payment fits one transaction. */
export const sharedAddresses = (a: PayPackAccounts): PublicKey[] => [
  a.config,
  a.splitConfig,
  a.reimburseAuthority,
  a.reimbursePool,
  a.ccTreasury,
  a.usdcMint,
  TOKEN_PROGRAM,
  SYSVAR_INSTRUCTIONS_PUBKEY,
];

/** Collector Crypt's pack transaction split into its fee payer's signature and the message it signed. */
export function ccSignedMessage(ccTransaction: Uint8Array): {
  signer: PublicKey;
  signature: Uint8Array;
  message: Uint8Array;
} {
  const signatures = ccTransaction[0];
  if (signatures !== 2) throw new Error("A pack transaction has exactly two signers.");
  const message = ccTransaction.subarray(1 + signatures * SIGNATURE_BYTES);
  // legacy message: three header bytes, then a one-byte account count (fewer than 128) and the keys; the fee payer is first
  const signer = new PublicKey(message.subarray(4, 36));
  return { signer, signature: ccTransaction.subarray(1, 1 + SIGNATURE_BYTES), message };
}

const discriminator = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);

export function payPackTransaction(input: {
  ccTransaction: Uint8Array;
  /** The pack's memo as it is written on chain: `cc-<uuid>:open`. */
  memo: string;
  program: PublicKey;
  server: PublicKey;
  feePayer: PublicKey;
  accounts: PayPackAccounts;
  /** When the reservation stops being payable, in seconds; the server's statement that it is fresh. */
  expiry: number;
  lookupTable: PublicKey;
  recentBlockhash: string;
}): VersionedTransaction {
  const { accounts: a } = input;
  const cc = ccSignedMessage(input.ccTransaction);
  const data = Buffer.alloc(16);
  discriminator("pay_pack").copy(data, 0);
  data.writeBigInt64LE(BigInt(input.expiry), 8);
  const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  const payPack = new TransactionInstruction({
    programId: input.program,
    keys: [
      { pubkey: input.server, isSigner: true, isWritable: false },
      w(a.split),
      w(a.splitConfig),
      r(a.config),
      w(a.escrow),
      w(a.reserve),
      r(a.reimburseAuthority),
      w(a.reimbursePool),
      w(a.ccTreasury),
      r(a.usdcMint),
      r(TOKEN_PROGRAM),
      r(SYSVAR_INSTRUCTIONS_PUBKEY),
    ],
    data,
  });
  const message = new TransactionMessage({
    payerKey: input.feePayer,
    recentBlockhash: input.recentBlockhash,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
      Ed25519Program.createInstructionWithPublicKey({
        publicKey: cc.signer.toBytes(),
        message: cc.message,
        signature: cc.signature,
      }),
      new TransactionInstruction({
        programId: MEMO_PROGRAM,
        keys: [],
        data: Buffer.from(input.memo, "utf8"),
      }),
      payPack,
    ],
  }).compileToV0Message([
    new AddressLookupTableAccount({
      key: input.lookupTable,
      state: {
        deactivationSlot: BigInt("18446744073709551615"),
        lastExtendedSlot: 0,
        lastExtendedSlotStartIndex: 0,
        addresses: sharedAddresses(a),
      },
    }),
  ]);
  return new VersionedTransaction(message);
}
