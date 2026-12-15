import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  pipe,
  type ReadonlyUint8Array,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getTransferCheckedInstruction } from "@solana-program/token";
import { MEMO_PROGRAM, PAYOUT_MEMO } from "../checkout/payouts";
import type { Line } from "./plan";

export const usdcAccountOf = async (wallet: string, mint: string): Promise<Address> =>
  (
    await findAssociatedTokenPda({
      owner: address(wallet),
      mint: address(mint),
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    })
  )[0];

/**
 * One payout transaction, unsigned: the payout memo, then a checked USDC transfer from the payer's own account to each
 * wallet's. The payer pays the fee and is its only signer. It opens no account: a wallet without a USDC account is
 * left out of the plan before this is built.
 */
export async function buildPayout(of: {
  payer: string;
  lines: Line[];
  usdcMint: string;
  decimals: number;
  blockhash: string;
  lastValidBlockHeight: bigint;
}) {
  const payer = createNoopSigner(address(of.payer));
  const mint = address(of.usdcMint);
  const source = await usdcAccountOf(of.payer, of.usdcMint);
  const transfers = await Promise.all(
    of.lines.map(async (line) =>
      getTransferCheckedInstruction({
        source,
        mint,
        destination: await usdcAccountOf(line.wallet, of.usdcMint),
        authority: payer,
        amount: line.amount,
        decimals: of.decimals,
      }),
    ),
  );
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    (m) => setTransactionMessageFeePayer(payer.address, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: of.blockhash as Blockhash, lastValidBlockHeight: of.lastValidBlockHeight },
        m,
      ),
    (m) =>
      appendTransactionMessageInstructions(
        [
          {
            programAddress: address(MEMO_PROGRAM),
            accounts: [{ address: payer.address, role: AccountRole.READONLY_SIGNER }],
            data: new TextEncoder().encode(PAYOUT_MEMO),
          },
          ...transfers,
        ],
        m,
      ),
  );
  const compiled = compileTransaction(message);
  return { wire: getBase64EncodedWireTransaction(compiled), messageBytes: compiled.messageBytes };
}

const same = (a: ReadonlyUint8Array, b: ReadonlyUint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/**
 * The signed transaction's first signature, only if it signs exactly the message that was built: what comes back from
 * a wallet is sent as it is, so a message changed on the way is refused here.
 */
export function signedPayout(
  signedWire: ReadonlyUint8Array,
  built: ReadonlyUint8Array,
  payer: string,
): Uint8Array | undefined {
  const tx = getTransactionDecoder().decode(signedWire);
  const signature = tx.signatures[address(payer)];
  return same(tx.messageBytes, built) && signature?.some((b) => b !== 0)
    ? new Uint8Array(signature)
    : undefined;
}
