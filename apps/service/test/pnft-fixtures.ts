// The real devnet pNFT the program's tests use (one clean Collector Crypt pNFT, its rule set and its Token Metadata
// accounts), read as the flat JSON the program's fixtures are in, and the patches the pNFT tests apply to it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  FOUNDATION_RULE_SET_ADDRESS,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  findTokenRecordAddress,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@card-margin/sdk";
import {
  type Address,
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase64Decoder,
  getBase64Encoder,
} from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { RawAccount } from "../src/chain";
import { quoteDigest } from "../src/quote";

const dir = fileURLToPath(new URL("../../../programs/card_margin/tests/fixtures/pnft/", import.meta.url));

interface Flat {
  pubkey: string;
  owner: string;
  data: string;
}

function flat(file: string): Flat {
  return JSON.parse(readFileSync(`${dir}${file}.json`, "utf8"));
}

function account(file: string, at?: Address): RawAccount {
  const f = flat(file);
  return {
    address: at ?? address(f.pubkey),
    owner: address(f.owner),
    data: new Uint8Array(getBase64Encoder().encode(f.data)),
  };
}

export const PNFT_MINT = address(flat("pnft_mint.devnet").pubkey);
export const PNFT_MINT_ACCOUNT = account("pnft_mint.devnet");
export const PNFT_METADATA = account("pnft_metadata.devnet");
export const PNFT_RULE_SET = account("rule_set.devnet");
export const DEVNET_REVIEWED_REVISION = 2;
export { AUTH_RULES_PROGRAM_ADDRESS, FOUNDATION_RULE_SET_ADDRESS, TOKEN_METADATA_PROGRAM_ADDRESS };

/** A copy of an account with its data patched. */
export function patched(source: RawAccount, patch: (data: Uint8Array) => void): RawAccount {
  const data = new Uint8Array(source.data);
  patch(data);
  return { ...source, data };
}

/** Where the verified collection's key sits in the Metadata: found by its bytes, since the fields before it vary. */
export function collectionKeyAt(data: Uint8Array, key: Address): number {
  const at = Buffer.from(data).indexOf(Buffer.from(getAddressEncoder().encode(key)));
  if (at < 3) throw new Error("the collection key is not in the Metadata");
  return at;
}

/**
 * The Custody's holding of the fixture pNFT as the chain would show it: a token account of one owned by `custody`, and
 * the TokenRecord Token Metadata keeps for it, each at the address the program derives.
 */
export async function custodyHolds(custody: Address) {
  const token = await findPnftTokenAddress(custody, PNFT_MINT);
  const record = await findTokenRecordAddress(PNFT_MINT, token);
  const tokenAccount = patched(account("pnft_token_account.devnet", token), (data) => {
    data.set(getAddressEncoder().encode(custody), 32);
  });
  return { token: tokenAccount, record: account("pnft_token_record.devnet", record) };
}

export async function metadataAddress() {
  return findPnftMetadataAddress(PNFT_MINT);
}

export { TOKEN_PROGRAM_ADDRESS };

/** The twelve addresses of Collector Crypt's devnet lookup table, as dumped on 2026-11-22. */
export function collectorCryptTableEntries(): Address[] {
  const data = account("cc_lookup_table.devnet").data;
  const entries: Address[] = [];
  for (let at = 56; at + 32 <= data.length; at += 32)
    entries.push(getAddressDecoder().decode(data.subarray(at, at + 32)));
  return entries;
}

/** The data of an Ed25519 verification instruction for one signature in itself over a 32-byte message. */
export function ed25519Data(publicKey: Address, signature: Uint8Array, message: Uint8Array): string {
  const data = new Uint8Array(144);
  const view = new DataView(data.buffer);
  data.set([1, 0], 0);
  for (const [at, value] of [
    [2, 48],
    [4, 0xffff],
    [6, 16],
    [8, 0xffff],
    [10, 112],
    [12, 32],
    [14, 0xffff],
  ] as const) {
    view.setUint16(at, value, true);
  }
  data.set(getAddressEncoder().encode(publicKey), 16);
  data.set(signature, 48);
  data.set(message, 112);
  return getBase64Decoder().decode(data);
}

/**
 * A Quote for `custody` and `card` in the shape of Collector Crypt's response: its digest is the message of the Ed25519
 * instruction, with a zero signature (the Attestor checks what a Quote is for, not who signed it).
 */
export function quoteFor(input: {
  card: Address;
  custody: Address;
  base: Record<string, unknown>;
  ccProgram: Address;
  usdcMint: Address;
  standard?: string;
}) {
  const { base } = input;
  const quote = { ...base } as Record<string, unknown> & {
    price: string;
    expiresAt: number;
    quoteId: string;
    destinationOwner: string;
    memo: string;
  };
  const digest = quoteDigest({
    ccProgram: input.ccProgram,
    seller: input.custody,
    asset: input.card,
    paymentMint: input.usdcMint,
    quote: { ...quote, destinationOwner: address(quote.destinationOwner) } as never,
  });
  return {
    ...quote,
    ...(input.standard === undefined ? {} : { standard: input.standard }),
    ed25519Instruction: {
      programId: "Ed25519SigVerify111111111111111111111111111",
      data: ed25519Data(address("11111111111111111111111111111112"), new Uint8Array(64), digest),
    },
  };
}
