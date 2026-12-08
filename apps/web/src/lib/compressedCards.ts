import { COLLECTOR_CRYPT_CORE_COLLECTION, COLLECTOR_CRYPT_TREE } from "@kasor/sdk";
import { type Address, address, isAddress } from "@solana/kit";
import { RPC_URL } from "./config";

/** A compressed Card a wallet holds, as Your Cards lists it. */
export type OwnedCompressed = {
  address: Address;
  owner: Address;
  name: string;
  uri: string;
  standard: "compressed";
  borrowable: boolean;
};

/** One page of the DAS API's `getAssetsByOwner`: its `result`. */
export type OwnerAssetsCall = (params: {
  ownerAddress: Address;
  page: number;
  limit: number;
}) => Promise<unknown>;

const PAGE = 1_000;
/** A wallet with more Cards than this is listed only this far: pages are read one after another. */
const MAX_PAGES = 5;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : undefined;

/** One of Collector Crypt's live compressed Cards, read from a DAS asset; `unencumbered` when a Deposit could move it. */
export type CompressedAsset = {
  address: Address;
  owner: Address;
  name: string;
  uri: string;
  unencumbered: boolean;
};

/**
 * A DAS asset (`getAsset`, or one item of `getAssetsByOwner`) read as a compressed Card: a live Bubblegum V2 leaf of
 * Collector Crypt's tree and collection. Unencumbered when it has no delegate (a listing), is not frozen and can be
 * transferred, as the Deposit needs. `undefined` for anything else.
 */
export function readCompressedAsset(item: unknown): CompressedAsset | undefined {
  const a = obj(item);
  const compression = obj(a?.compression);
  const ownership = obj(a?.ownership);
  const content = obj(a?.content);
  const collection = (Array.isArray(a?.grouping) ? a.grouping.map(obj) : []).find(
    (g) => g?.group_key === "collection",
  )?.group_value;
  const owner = ownership?.owner;
  if (
    a?.interface !== "MplBubblegumV2" ||
    compression?.compressed !== true ||
    a.burnt !== false ||
    compression.tree !== COLLECTOR_CRYPT_TREE ||
    collection !== COLLECTOR_CRYPT_CORE_COLLECTION ||
    typeof owner !== "string" ||
    !isAddress(owner) ||
    typeof a.id !== "string" ||
    !isAddress(a.id)
  )
    return undefined;
  const name = obj(content?.metadata)?.name;
  const uri = content?.json_uri;
  return {
    address: address(a.id),
    owner: address(owner),
    name: typeof name === "string" ? name : "",
    uri: typeof uri === "string" ? uri : "",
    unencumbered:
      ownership?.delegated !== true &&
      ownership?.frozen !== true &&
      ownership?.non_transferable !== true &&
      compression.flags === 0,
  };
}

/**
 * The compressed Cards `owner` holds in a `getAssetsByOwner` answer, borrowable when the server lends against compressed
 * Cards and the Card is unencumbered.
 */
export function readOwnedCompressedCards(
  result: unknown,
  owner: Address,
  lending: boolean,
): OwnedCompressed[] {
  const items = obj(result)?.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): OwnedCompressed[] => {
    const card = readCompressedAsset(item);
    if (!card || card.owner !== owner) return [];
    return [
      {
        address: card.address,
        owner,
        name: card.name,
        uri: card.uri,
        standard: "compressed",
        borrowable: lending && card.unencumbered,
      },
    ];
  });
}

/** The DAS API's `getAssetsByOwner` through the app's RPC. */
export const ownerAssetsOverRpc =
  (url: string = RPC_URL, fetchFn: typeof fetch = fetch): OwnerAssetsCall =>
  async (params) => {
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAssetsByOwner", params }),
    });
    if (!response.ok) throw new Error(`the DAS API answered ${response.status} to getAssetsByOwner`);
    const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
    if (body.error) throw new Error(`the DAS API's getAssetsByOwner: ${body.error.message ?? ""}`);
    return body.result;
  };

/** Every compressed Card `owner` holds, page by page; a throw when the API cannot be asked. */
export async function fetchOwnedCompressedCards(
  owner: Address,
  lending: boolean,
  call: OwnerAssetsCall = ownerAssetsOverRpc(),
): Promise<OwnedCompressed[]> {
  const cards: OwnedCompressed[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await call({ ownerAddress: owner, page, limit: PAGE });
    cards.push(...readOwnedCompressedCards(result, owner, lending));
    const items = obj(result)?.items;
    if (!Array.isArray(items) || items.length < PAGE) break;
  }
  return cards;
}
