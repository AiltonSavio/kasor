import { getCompiledTransactionMessageDecoder, type ReadonlyUint8Array } from "@solana/kit";

/** Decodes the message of a version 0 transaction; throws for any other version. */
export function decodeV0Message(bytes: ReadonlyUint8Array) {
  const message = getCompiledTransactionMessageDecoder().decode(bytes);
  if (message.version !== 0) throw new Error(`expected a version 0 transaction, found ${message.version}`);
  return message;
}
