import { loadSigner, signerFromJson } from "@kasor/service";
import type { KeyPairSigner } from "@solana/kit";

export type ServerKeyName = "ATTESTOR_KEY" | "DRIP_FUNDER_KEY";

export type KeySource =
  | { kind: "secret"; name: ServerKeyName; json: string }
  | { kind: "file"; path: string };

/**
 * A server key is the secret `<NAME>` (the key file's contents, on a host with no disk) or the file `<NAME>_FILE` names.
 */
export function keySource(
  env: Record<string, string | undefined>,
  name: ServerKeyName,
): KeySource | undefined {
  const json = env[name];
  if (json) return { kind: "secret", name, json };
  const path = env[`${name}_FILE`];
  return path ? { kind: "file", path } : undefined;
}

export async function signerOf(source: KeySource): Promise<KeyPairSigner> {
  return source.kind === "secret"
    ? signerFromJson(source.json, source.name)
    : (await loadSigner(source.path)).signer;
}
