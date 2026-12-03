import { readFileSync, statSync } from "node:fs";
import { createKeyPairSignerFromBytes, type KeyPairSigner } from "@solana/kit";

export class KeyFileError extends Error {}

/**
 * A key as the JSON array a key file holds. `what` names where it came from in the error: the file's path, or the
 * setting when the key is a secret of the host (a Worker has no disk).
 */
export async function signerFromJson(raw: string, what: string): Promise<KeyPairSigner> {
  let bytes: unknown;
  try {
    bytes = JSON.parse(raw);
  } catch {
    throw new KeyFileError(`${what} is not a JSON array of 64 bytes`);
  }
  const isKey =
    Array.isArray(bytes) &&
    bytes.length === 64 &&
    bytes.every((b) => Number.isInteger(b) && (b as number) >= 0 && (b as number) <= 255);
  if (!isKey) throw new KeyFileError(`${what} is not a JSON array of 64 bytes`);
  return createKeyPairSignerFromBytes(new Uint8Array(bytes as number[]));
}

export async function loadSigner(path: string): Promise<{ signer: KeyPairSigner; looseMode: boolean }> {
  let raw: string;
  let mode: number;
  try {
    raw = readFileSync(path, "utf8");
    mode = statSync(path).mode;
  } catch {
    throw new KeyFileError(`cannot read the key file at ${path}`);
  }
  return { signer: await signerFromJson(raw, path), looseMode: (mode & 0o077) !== 0 };
}
