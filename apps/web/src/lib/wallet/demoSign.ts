import {
  type Address,
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";

/** The demo wallet's address for a seed: loaded only when the address is not kept beside the seed. */
export async function demoAddress(seed: Uint8Array): Promise<Address> {
  return getAddressFromPublicKey((await createKeyPairFromPrivateKeyBytes(seed)).publicKey);
}

/**
 * The demo wallet's signature on a wire transaction. Loaded on the first sign, so reconnecting the demo wallet loads no
 * key or transaction code. It refuses to sign if the seed is not the wallet's.
 */
export async function signWithDemoKey(
  seed: Uint8Array,
  address: string,
  transaction: Uint8Array,
): Promise<Uint8Array> {
  const keyPair = await createKeyPairFromPrivateKeyBytes(seed);
  if ((await getAddressFromPublicKey(keyPair.publicKey)) !== address)
    throw new Error("The demo wallet's key does not match its address. Disconnect it and open it again.");
  const decoded = getTransactionDecoder().decode(transaction);
  const signed = await partiallySignTransaction([keyPair], decoded);
  return new Uint8Array(getTransactionEncoder().encode(signed));
}

export async function signDemoMessage(seed: Uint8Array, message: Uint8Array) {
  const pair = await createKeyPairFromPrivateKeyBytes(seed);
  return new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, Uint8Array.from(message)));
}
