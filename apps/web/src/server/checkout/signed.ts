import { createHash } from "node:crypto";
import {
  address,
  getBase58Decoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  type SignatureBytes,
  verifySignature,
} from "@solana/kit";

const decoder = getTransactionDecoder();
const base58 = getBase58Decoder();

const sha256 = (bytes: ArrayLike<number>) =>
  createHash("sha256").update(Uint8Array.from(bytes)).digest("hex");

/** SHA-256 (hex) of a wire transaction's message, signed or not; undefined for bytes that are not a transaction. */
export function messageHashOf(bytes: Uint8Array): string | undefined {
  try {
    return sha256(decoder.decode(bytes).messageBytes);
  } catch {
    return undefined;
  }
}

/**
 * A wire transaction the wallet signed as its fee payer: its message's hash and its signature, which names the
 * transaction on chain. Undefined when the bytes are not a transaction, the wallet is not the fee payer or its
 * signature is missing or does not verify.
 */
export async function signedByWallet(
  bytes: Uint8Array,
  wallet: string,
): Promise<{ messageHash: string; signature: string } | undefined> {
  let tx: ReturnType<typeof decoder.decode>;
  try {
    tx = decoder.decode(bytes);
  } catch {
    return undefined;
  }
  const [payer, signature] = Object.entries(tx.signatures)[0] ?? [];
  if (payer !== wallet || !signature) return undefined;
  const key = await getPublicKeyFromAddress(address(wallet));
  if (!(await verifySignature(key, signature as SignatureBytes, tx.messageBytes))) return undefined;
  return { messageHash: sha256(tx.messageBytes), signature: base58.decode(signature) };
}
