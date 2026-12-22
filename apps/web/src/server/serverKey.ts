import { readFile } from "node:fs/promises";
import { loadSigner, signerFromJson } from "@kasor/service";
import type { KeyPairSigner } from "@solana/kit";

export type ServerKeyName = "ATTESTOR_KEY" | "ROOM_SERVER_KEY" | "DRIP_FUNDER_KEY" | "CC_PARTNER_KEY";

export type KeySource =
  | { kind: "secret"; name: ServerKeyName; value: string }
  | { kind: "file"; path: string };

/**
 * A server key is the secret `<NAME>` (the key file's contents, on a host with no disk) or the file `<NAME>_FILE` names.
 */
export function keySource(
  env: Record<string, string | undefined>,
  name: ServerKeyName,
): KeySource | undefined {
  const value = env[name];
  if (value) return { kind: "secret", name, value };
  const path = env[`${name}_FILE`];
  return path ? { kind: "file", path } : undefined;
}

export async function signerOf(source: KeySource): Promise<KeyPairSigner> {
  return source.kind === "secret"
    ? signerFromJson(source.value, source.name)
    : (await loadSigner(source.path)).signer;
}

/** A key that is text, not a keypair: the secret's value or the file's contents, without surrounding white space. */
export async function textOf(source: KeySource): Promise<string> {
  const text = source.kind === "secret" ? source.value : await readFile(source.path, "utf8");
  return text.trim();
}
