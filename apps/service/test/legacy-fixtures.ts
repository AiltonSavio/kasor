// The real mainnet legacy Card (`Ev4HXPM5…`, Token Metadata `NonFungible`, Collector Crypt's verified collection) the
// program's tests use, read as the flat JSON the fixtures are in, and the token accounts a holder of it has.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COLLECTOR_CRYPT_PNFT_COLLECTION, findPnftTokenAddress } from "@card-margin/sdk";
import { type Address, address, getAddressEncoder, getBase64Encoder } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { RawAccount } from "../src/chain";
import { collectionKeyAt } from "./pnft-fixtures";

export const legacyFixtureDir = fileURLToPath(
  new URL("../../../programs/card_margin/tests/fixtures/legacy/", import.meta.url),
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
/** Mainnet's `cc_buyback` policy account, unpatched: its quote signer is mainnet's. */
export const MAINNET_POLICY = account("policy");
/** The Metadata's verified collection key, where it sits in the bytes. */
export const LEGACY_COLLECTION_AT = collectionKeyAt(LEGACY_METADATA.data, COLLECTOR_CRYPT_PNFT_COLLECTION);

/** An SPL token account of one `mint` owned by `owner`, initialized and with nothing else set, as `deposit_legacy` makes. */
export async function legacyToken(owner: Address, mint: Address = LEGACY_MINT): Promise<RawAccount> {
  const data = new Uint8Array(165);
  data.set(getAddressEncoder().encode(mint), 0);
  data.set(getAddressEncoder().encode(owner), 32);
  new DataView(data.buffer).setBigUint64(64, 1n, true);
  data[108] = 1;
  return { address: await findPnftTokenAddress(owner, mint), owner: TOKEN_PROGRAM_ADDRESS, data };
}

/** Where the token standard's option tag sits in a Metadata: after the strings, creators, and the optional fields before it. */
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
