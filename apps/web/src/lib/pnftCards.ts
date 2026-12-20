import {
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  decodePnftMetadata,
  FOUNDATION_RULE_SET_ADDRESS,
  findPnftMetadataAddress,
  isCollectorCryptLegacyCard,
  TOKEN_PROGRAM_ADDRESS,
  TOKEN_STANDARD_PROGRAMMABLE_NFT,
} from "@kasor/sdk";
import { type Address, getAddressDecoder } from "@solana/kit";
import { fromBase64, rpc } from "./chain";

export const METADATA_BATCH = 100;

export type PnftCard = {
  mint: Address;
  name: string;
  uri: string;
  ruleSet: Address | null;
  supported: boolean;
  borrowable: boolean;
};

const _MINT_AT = 33;
const NAMES_AT = 65;

const textDecoder = new TextDecoder();
const addressDecoder = getAddressDecoder();

function readPadded(data: Uint8Array, at: number): { value: string; next: number } | undefined {
  if (at + 4 > data.length) return undefined;
  const length = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
  const end = at + 4 + length;
  if (end > data.length) return undefined;
  // Token Metadata stores names and URIs padded with zero bytes to a fixed length.
  const text = textDecoder.decode(data.subarray(at + 4, end)).replace(/\0+$/, "");
  return { value: text, next: end };
}

export function readPnftCard(data: Uint8Array): PnftCard | undefined {
  const decoded = decodePnftMetadata(data);
  if (!decoded) return undefined;
  if (decoded.tokenStandard !== TOKEN_STANDARD_PROGRAMMABLE_NFT) return undefined;
  if (!decoded.collection?.verified || decoded.collection.key !== COLLECTOR_CRYPT_PNFT_COLLECTION) {
    return undefined;
  }
  const name = readPadded(data, NAMES_AT);
  const symbol = name && readPadded(data, name.next);
  const uri = symbol && readPadded(data, symbol.next);
  if (!name || !uri) return undefined;
  const allowed = decoded.ruleSet === null || decoded.ruleSet === FOUNDATION_RULE_SET_ADDRESS;
  return {
    mint: decoded.mint,
    name: name.value,
    uri: uri.value,
    ruleSet: decoded.ruleSet,
    supported: true,
    borrowable: allowed,
  };
}

export type LegacyCard = { mint: Address; name: string; uri: string };

export function readLegacyCard(data: Uint8Array): LegacyCard | undefined {
  const decoded = decodePnftMetadata(data);
  if (!decoded || !isCollectorCryptLegacyCard(decoded)) return undefined;
  const name = readPadded(data, NAMES_AT);
  const symbol = name && readPadded(data, name.next);
  const uri = symbol && readPadded(data, symbol.next);
  if (!name || !uri) return undefined;
  return { mint: decoded.mint, name: name.value, uri: uri.value };
}

export type TokenHolding = { mint: Address; owner: Address; amount: bigint };

export function readTokenHolding(data: Uint8Array): TokenHolding | undefined {
  if (data.length < 72) return undefined;
  return {
    mint: addressDecoder.decode(data.subarray(0, 32)),
    owner: addressDecoder.decode(data.subarray(32, 64)),
    amount: new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true),
  };
}

export function mintsHeldOnce(holdings: readonly TokenHolding[]): Address[] {
  const mints = new Set<Address>();
  for (const h of holdings) if (h.amount === 1n) mints.add(h.mint);
  return [...mints];
}

export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export type PnftReaders = {
  listTokenAccounts: (owner: Address) => Promise<TokenHolding[]>;
  readMetadata: (mints: Address[]) => Promise<(Uint8Array | null)[]>;
};

export const chainReaders: PnftReaders = {
  async listTokenAccounts(owner) {
    const accounts = await rpc
      .getTokenAccountsByOwner(
        owner,
        { programId: TOKEN_PROGRAM_ADDRESS },
        { commitment: "confirmed", encoding: "base64", dataSlice: { offset: 0, length: 72 } },
      )
      .send();
    return accounts.value.flatMap(({ account }) => {
      const held = readTokenHolding(fromBase64(account.data[0]));
      return held ? [held] : [];
    });
  },
  async readMetadata(mints) {
    const addresses = await Promise.all(mints.map((m) => findPnftMetadataAddress(m)));
    const { value } = await rpc
      .getMultipleAccounts(addresses, { commitment: "confirmed", encoding: "base64" })
      .send();
    return value.map((account) => (account ? fromBase64(account.data[0]) : null));
  },
};

export type OwnedPnft = {
  address: Address;
  owner: Address;
  name: string;
  uri: string;
  standard: "pnft" | "legacy";
  borrowable: boolean;
};

export async function fetchOwnedPnfts(
  owner: Address,
  readers: PnftReaders = chainReaders,
  legacyLending = false,
): Promise<OwnedPnft[]> {
  const mints = mintsHeldOnce(await readers.listTokenAccounts(owner));
  const cards: OwnedPnft[] = [];
  for (const batch of chunk(mints, METADATA_BATCH)) {
    const metadata = await readers.readMetadata(batch);
    metadata.forEach((data, i) => {
      const card = data ? readPnftCard(data) : undefined;
      if (card && card.mint === batch[i]) {
        cards.push({
          address: card.mint,
          owner,
          name: card.name,
          uri: card.uri,
          standard: "pnft",
          borrowable: card.borrowable,
        });
        return;
      }
      const legacy = data ? readLegacyCard(data) : undefined;
      if (legacy && legacy.mint === batch[i]) {
        cards.push({
          address: legacy.mint,
          owner,
          name: legacy.name,
          uri: legacy.uri,
          standard: "legacy",
          borrowable: legacyLending,
        });
      }
    });
  }
  return cards;
}
