import {
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  decodeNamedRuleSet,
  decodePnftMetadata,
  FOUNDATION_RULE_SET_ADDRESS,
  findPnftMetadataAddress,
  isCollectorCryptLegacyCard,
  TOKEN_STANDARD_PROGRAMMABLE_NFT,
} from "@card-margin/sdk";
import { type Address, getAddressDecoder } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { fromBase64, rpc } from "./chain";

/** Metadata accounts are read this many to a request. */
export const METADATA_BATCH = 100;

/** A Collector Crypt Card in a wallet or a Custody, read from its Token Metadata account. */
export type PnftCard = {
  mint: Address;
  name: string;
  uri: string;
  /** The rule set the Metadata names right now; null when it names none. */
  ruleSet: Address | null;
  /** In Collector Crypt's verified collection: it can be held, kept and sold back. */
  supported: boolean;
  /** Supported and under the one rule set (or none) the program lends against. */
  borrowable: boolean;
};

const _MINT_AT = 33;
const NAMES_AT = 65;

function readPadded(data: Uint8Array, at: number): { value: string; next: number } | undefined {
  if (at + 4 > data.length) return undefined;
  const length = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
  const end = at + 4 + length;
  if (end > data.length) return undefined;
  // Token Metadata stores names and URIs padded with zero bytes to a fixed length.
  const text = new TextDecoder().decode(data.subarray(at + 4, end)).replace(/\0+$/, "");
  return { value: text, next: end };
}

/**
 * What the app shows of a Token Metadata account: the name and URI, and whether it is a Collector Crypt programmable NFT.
 * Undefined for anything else, so a pNFT of another collection, one whose collection is not verified, or another kind of
 * token never reaches a Player's list.
 */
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

/** A Collector Crypt legacy Token Metadata NFT (token standard 0, no rule set), as the lists show it. */
export type LegacyCard = { mint: Address; name: string; uri: string };

/**
 * What the app shows of a Token Metadata account that is a Collector Crypt legacy NFT: the Cards `deposit_legacy` accepts (the
 * SDK's `isCollectorCryptLegacyCard`). Undefined for anything else, a pNFT included.
 */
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

/** A classic SPL Token account's mint, owner and amount: the first 72 bytes. */
export function readTokenHolding(data: Uint8Array): TokenHolding | undefined {
  if (data.length < 72) return undefined;
  const decoder = getAddressDecoder();
  return {
    mint: decoder.decode(data.subarray(0, 32)),
    owner: decoder.decode(data.subarray(32, 64)),
    amount: new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true),
  };
}

/** The mints a wallet holds exactly one of, once each: the only tokens that can be a Card. */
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
  /** The Metadata account of each mint, in order; null where it does not exist. */
  readMetadata: (mints: Address[]) => Promise<(Uint8Array | null)[]>;
};

export const chainReaders: PnftReaders = {
  async listTokenAccounts(owner) {
    // Only the first 72 bytes of each account are needed: the mint, the owner and the amount.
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

/** A Token Metadata Card (a pNFT or a legacy NFT) as the lists see it; the same shape as a Core Card. */
export type OwnedPnft = {
  address: Address;
  owner: Address;
  name: string;
  uri: string;
  standard: "pnft" | "legacy";
  borrowable: boolean;
};

/**
 * The Collector Crypt pNFTs and legacy NFTs a wallet holds. A legacy NFT is borrowable only when `legacyLending` says new
 * legacy Draws are open. Token accounts holding exactly one are found first, then only those mints'
 * Metadata are read, in batches of 100, so a wallet with many tokens costs a few requests, not one per token.
 */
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

/**
 * The rule sets an exit may pass for a pNFT, read from its Metadata as it stands now with the lenient reader the program and
 * the Bot use: the one it names (`some`), none (`none`), or, when the Metadata has a shape the app does not know (`unknown`),
 * the Foundation's and then none, for the caller to choose between by simulating, because Token Metadata decides and the
 * exit must not stop on a reader that is stricter than it. Throws only when there is no Metadata at all.
 */
export async function ruleSetCandidates(
  mint: Address,
  readers: PnftReaders = chainReaders,
): Promise<(Address | null)[]> {
  const [data] = await readers.readMetadata([mint]);
  if (!data) throw new Error(DETAILS_UNREADABLE);
  const named = decodeNamedRuleSet(data);
  if (named.kind === "some") return [named.key];
  if (named.kind === "none") return [null];
  return [FOUNDATION_RULE_SET_ADDRESS, null];
}

/** What a Player reads when a Card's details cannot be read from the network. */
export const DETAILS_UNREADABLE =
  "We could not read this Card's details from the Solana network. Try again in a moment.";
