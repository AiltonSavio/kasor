import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COLLECTOR_CRYPT_PNFT_COLLECTION, findPnftTokenAddress } from "@kasor/sdk";
import { type Address, address, getAddressEncoder, getBase64Encoder } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { RawAccount } from "../src/chain";
import { collectionKeyAt } from "./pnft-fixtures";

export const legacyFixtureDir = fileURLToPath(
  new URL("../../../programs/kasor/tests/fixtures/legacy/", import.meta.url),
);

interface Flat {
  pubkey: string;
  owner: string;
  data: string;
}

const flat = (name: string): Flat =>
  JSON.parse(readFileSync(`${legacyFixtureDir}${name}.mainnet.json`, "utf8"));

function account(name: string): RawAccount {
  const f = flat(name);
  return {
    address: address(f.pubkey),
    owner: address(f.owner),
    data: new Uint8Array(getBase64Encoder().encode(f.data)),
  };
}

export const LEGACY_MINT = address(flat("legacy_mint").pubkey);
export const LEGACY_MINT_ACCOUNT = account("legacy_mint");
export const LEGACY_METADATA = account("legacy_metadata");
export const MAINNET_POLICY = account("policy");
export const LEGACY_COLLECTION_AT = collectionKeyAt(LEGACY_METADATA.data, COLLECTOR_CRYPT_PNFT_COLLECTION);

export async function legacyToken(owner: Address, mint: Address = LEGACY_MINT): Promise<RawAccount> {
  const data = new Uint8Array(165);
  data.set(getAddressEncoder().encode(mint), 0);
  data.set(getAddressEncoder().encode(owner), 32);
  new DataView(data.buffer).setBigUint64(64, 1n, true);
  data[108] = 1;
  return { address: await findPnftTokenAddress(owner, mint), owner: TOKEN_PROGRAM_ADDRESS, data };
}

export function tokenStandardTagAt(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset);
  let o = 65;
  for (let i = 0; i < 3; i++) o += 4 + view.getUint32(o, true);
  o += 2;
  o += data[o] === 1 ? 1 + 4 + view.getUint32(o + 1, true) * 34 : 1;
  o += 2;
  o += data[o] === 1 ? 2 : 1;
  return o;
}
