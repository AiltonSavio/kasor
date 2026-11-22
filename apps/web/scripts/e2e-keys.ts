import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Saves the end-to-end run's fresh wallet key (64 bytes: seed then public key, as `solana-keygen` writes it) in
 * `dir`, named by its address and readable only by its owner. Written before the wallet is funded, so a run that dies
 * halfway leaves a key that can clean up what it left (a deposited Card, a Claim balance).
 */
export function saveKeyFile(dir: string, address: string, seed: Uint8Array, publicKey: Uint8Array): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `${address}.json`);
  writeFileSync(path, JSON.stringify([...seed, ...publicKey]), { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

/** Deletes the key when the run finished clean; keeps it when it failed or left something open. */
export function removeKeyFile(path: string, options: { keep: boolean }): "removed" | "kept" {
  if (options.keep) return "kept";
  rmSync(path, { force: true });
  return "removed";
}
