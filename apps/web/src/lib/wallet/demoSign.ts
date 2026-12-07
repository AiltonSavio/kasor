import { getTransactionDecoder, getTransactionEncoder, partiallySignTransaction } from "@solana/kit";

/** The demo wallet's signature on a wire transaction: loaded on the first sign, so reconnecting it loads no transaction code. */
export async function signWithDemoKey(keyPair: CryptoKeyPair, transaction: Uint8Array): Promise<Uint8Array> {
  const decoded = getTransactionDecoder().decode(transaction);
  const signed = await partiallySignTransaction([keyPair], decoded);
  return new Uint8Array(getTransactionEncoder().encode(signed));
}
