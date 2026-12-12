import { writeFileSync, unlinkSync } from "node:fs";
import { createKeyPairFromPrivateKeyBytes, getAddressFromPublicKey } from "@solana/kit";

// Exclusive creation protects any existing operator file. Use only with an isolated local devnet server.
export async function approveFixture(origin, mint, seed) {
  const file = process.env.TOKEN_PACK_AUTHORITY_FILE;
  if (!file) throw new Error("Set TOKEN_PACK_AUTHORITY_FILE to the isolated server's unused fixture path.");
  const wallet = await getAddressFromPublicKey((await createKeyPairFromPrivateKeyBytes(seed)).publicKey);
  const issued = Date.now();
  const row = {
    network: "devnet", status: "approved", origin, mint, wallet,
    issued, expires: issued + 3600000, decision: crypto.randomUUID(),
  };
  writeFileSync(file, JSON.stringify([row]), { flag: "wx", mode: 0o600 });
  return () => unlinkSync(file);
}
