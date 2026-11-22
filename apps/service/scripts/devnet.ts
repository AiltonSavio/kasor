// Helpers for the devnet scripts: RPC, key files, sending and confirming a wire transaction.
import { readFileSync } from "node:fs";
import {
  type Address,
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  getBase64Decoder,
  getBase64Encoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type KeyPairSigner,
  partiallySignTransaction,
  type Signature,
} from "@solana/kit";

export const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
export const CC_API = process.env.CC_API_BASE ?? "https://dev-gacha.collectorcrypt.com";
export const rpc = createSolanaRpc(RPC);

export async function signerFrom(path: string | undefined): Promise<KeyPairSigner> {
  if (!path) throw new Error("a key file path is missing");
  return createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(path, "utf8"))));
}

export const cardFromEnv = (): Address => address(process.env.CARD ?? "");

const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));

/** Signs a base64 wire transaction as `signer`, sends it and waits until it is confirmed. */
export async function signAndSend(wire: string, signer: KeyPairSigner): Promise<Signature> {
  const decoded = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(wire)));
  const signed = await partiallySignTransaction([signer.keyPair], decoded);
  const encoded = getBase64Decoder().decode(getTransactionEncoder().encode(signed)) as never;
  const signature = await rpc
    .sendTransaction(encoded, { encoding: "base64", preflightCommitment: "confirmed" })
    .send();
  for (let i = 0; i < 60; i++) {
    const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
    if (status?.err) throw new Error(`transaction failed: ${json(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
      return signature;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`not confirmed: ${signature}`);
}
