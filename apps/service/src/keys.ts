import { readFileSync, statSync } from "node:fs";
import { createKeyPairSignerFromBytes, type KeyPairSigner } from "@solana/kit";

export class KeyFileError extends Error {}

/**
 * Reads a key file (a JSON array of 64 secret-key bytes, as `solana-keygen` writes it). The error messages name the
 * path and the problem and never include the file's content.
 */
export async function loadSigner(path: string): Promise<{ signer: KeyPairSigner; looseMode: boolean }> {
  let raw: string;
  let mode: number;
  try {
    raw = readFileSync(path, "utf8");
    mode = statSync(path).mode;
  } catch {
    throw new KeyFileError(`cannot read the key file at ${path}`);
  }
  let bytes: unknown;
  try {
    bytes = JSON.parse(raw);
  } catch {
    throw new KeyFileError(`${path} is not a JSON array of 64 bytes`);
  }
  const isKey =
    Array.isArray(bytes) &&
    bytes.length === 64 &&
    bytes.every((b) => Number.isInteger(b) && (b as number) >= 0 && (b as number) <= 255);
  if (!isKey) throw new KeyFileError(`${path} is not a JSON array of 64 bytes`);
  const signer = await createKeyPairSignerFromBytes(new Uint8Array(bytes as number[]));
  return { signer, looseMode: (mode & 0o077) !== 0 };
}
