import {
  type Address,
  address,
  getAddressEncoder,
  getBase58Encoder,
  getProgramDerivedAddress,
  getU64Encoder,
} from "@solana/kit";
import type { CompressedLeafArgs, LeafNowArgs } from "./generated";

export const BUBBLEGUM_PROGRAM_ADDRESS = address("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
export const ACCOUNT_COMPRESSION_PROGRAM_ADDRESS = address("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
export const NOOP_PROGRAM_ADDRESS = address("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
/** Collector Crypt's tree of compressed Cards, the only one a split's confirmation accepts; the same on both clusters. */
export const COLLECTOR_CRYPT_TREE = address("CCTREEA8hbsXNCf77tUEgbHaBFV9CmgfuQWfeNXHQ34h");
/** Its TreeConfig, Bubblegum's address of the tree (`findTreeConfigAddress`), written out for the lookup table. */
export const COLLECTOR_CRYPT_TREE_CONFIG = address("KUg3yscy8HrcRrzWkCjqkMSMcAW8DBqFonov4fDb7F8");
/** The Core collection of Collector Crypt's Cards, compressed ones included; the same on both clusters. */
export const COLLECTOR_CRYPT_CORE_COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");

/** A compressed Card's address: Bubblegum's address of its tree and the leaf's nonce. */
export async function findCompressedCardAddress(tree: Address, nonce: bigint): Promise<Address> {
  const [card] = await getProgramDerivedAddress({
    programAddress: BUBBLEGUM_PROGRAM_ADDRESS,
    seeds: ["asset", getAddressEncoder().encode(tree), getU64Encoder().encode(nonce)],
  });
  return card;
}

export async function findTreeConfigAddress(tree: Address): Promise<Address> {
  const [config] = await getProgramDerivedAddress({
    programAddress: BUBBLEGUM_PROGRAM_ADDRESS,
    seeds: [getAddressEncoder().encode(tree)],
  });
  return config;
}

const TREE_HEADER = 56;

/** A tree's depth, and how many of its levels its account keeps on chain (the canopy): a proof needs the rest. */
export type TreeShape = { depth: number; canopyDepth: number };

/** Collector Crypt's tree's shape (on both clusters), so a reader need not fetch its account of over a million bytes. */
export const COLLECTOR_CRYPT_TREE_SHAPE: TreeShape = { depth: 20, canopyDepth: 14 };

/**
 * A tree's shape from its account: a header with its buffer size and depth, the change log (`buffer + 1` entries of a root,
 * a path and an index), the rightmost proof, then the canopy's `2^(canopy+1) - 2` nodes.
 */
export function treeShapeOf(tree: Uint8Array): TreeShape {
  const view = new DataView(tree.buffer, tree.byteOffset, tree.byteLength);
  const buffer = view.getUint32(2, true);
  const depth = view.getUint32(6, true);
  const nodes = (tree.length - TREE_HEADER - (24 + (buffer + 1) * (40 + 32 * depth))) / 32;
  return { depth, canopyDepth: Math.round(Math.log2(nodes + 2)) - 1 };
}

/** A compressed Card as one moment of the tree has it: what a transfer of it names and the proof below the canopy. */
export type CompressedCard = {
  card: Address;
  tree: Address;
  owner: Address;
  delegate: Address;
  /** Its Core collection, or null for a leaf in none. */
  collection: Address | null;
  /** Frozen or non-transferable: Bubblegum moves it for nobody but Collector Crypt's delegates. */
  locked: boolean;
  leaf: CompressedLeafArgs;
  proof: Address[];
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : undefined;
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
const hash = (v: unknown) => {
  const s = str(v);
  if (!s) return undefined;
  const bytes = getBase58Encoder().encode(s);
  return bytes.length === 32 ? new Uint8Array(bytes) : undefined;
};

/**
 * A Bubblegum V2 Card from the DAS API's `getAsset` and `getAssetProof` answers (their `result`s), with the proof cut to
 * the levels below the tree's canopy. `undefined` when the answers are not a live V2 leaf, not of the same moment (the
 * asset's leaf hash is not the proof's leaf: read both again), or the proof is not the tree's full depth.
 */
export function readCompressedCard(
  asset: unknown,
  proof: unknown,
  shape: TreeShape,
): CompressedCard | undefined {
  const a = obj(asset);
  const p = obj(proof);
  const compression = obj(a?.compression);
  const ownership = obj(a?.ownership);
  if (!a || !compression || !liveLeaf(a)) return undefined;
  const id = str(a.id);
  const tree = str(compression.tree);
  const owner = str(ownership?.owner);
  const nodes = Array.isArray(p?.proof) ? p.proof.map(str) : [];
  const nonce = compression.leaf_id;
  const nodeIndex = p?.node_index;
  const dataHash = hash(compression.data_hash);
  const creatorHash = hash(compression.creator_hash);
  const assetDataHash = hash(compression.asset_data_hash);
  const root = hash(p?.root);
  const leafHash = hash(p?.leaf);
  const assetHash = hash(compression.asset_hash);
  if (
    !id ||
    !tree ||
    !owner ||
    p?.tree_id !== tree ||
    !leafHash ||
    !assetHash ||
    leafHash.some((byte, i) => byte !== assetHash[i]) ||
    typeof nonce !== "number" ||
    nodeIndex !== nonce + 2 ** shape.depth ||
    typeof compression.flags !== "number" ||
    !dataHash ||
    !creatorHash ||
    !assetDataHash ||
    !root ||
    nodes.length !== shape.depth ||
    nodes.some((n) => n === undefined)
  ) {
    return undefined;
  }
  const { depth, canopyDepth } = shape;
  const collection = (Array.isArray(a.grouping) ? a.grouping.map(obj) : []).find(
    (g) => g?.group_key === "collection",
  )?.group_value;
  return {
    card: address(id),
    tree: address(tree),
    owner: address(owner),
    delegate: address(str(ownership?.delegate) ?? owner),
    collection: typeof collection === "string" ? address(collection) : null,
    locked: ownership?.frozen === true || ownership?.non_transferable === true || compression.flags !== 0,
    leaf: {
      root,
      dataHash,
      creatorHash,
      assetDataHash,
      flags: compression.flags,
      nonce: BigInt(nonce),
      index: nonce,
    },
    proof: (nodes as string[]).slice(0, depth - canopyDepth).map((n) => address(n)),
  };
}

/** One call of the DAS API (`getAsset` or `getAssetProof`): its `result`, or a throw when the API cannot be asked. */
export type DasCall = (method: "getAsset" | "getAssetProof", params: { id: Address }) => Promise<unknown>;

/** The DAS API's "no such asset" (or proof): what an address that is not a compressed Card, or not indexed yet, gets. */
const NOT_FOUND = /asset (proof )?not found/i;

/**
 * The DAS API over JSON-RPC at `url`: each call's `result`; `null` when the API answers that the asset or its proof does not
 * exist (an address that is not a compressed Card, or one not indexed yet); a throw for anything else, so an outage is never
 * read as "not a compressed Card".
 */
export function dasOverHttp(url: string, fetchFn: typeof fetch = fetch): DasCall {
  return async (method, params) => {
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!response.ok) throw new Error(`the DAS API answered ${response.status} to ${method}`);
    const body = (await response.json()) as { result?: unknown; error?: { code?: number; message?: string } };
    if (body.error) {
      const message = body.error.message ?? "";
      if (NOT_FOUND.test(message)) return null;
      throw new Error(`the DAS API's ${method}: ${message}`);
    }
    return body.result ?? null;
  };
}

/**
 * Card `card` as the DAS API has it now, read just before a transaction that moves or proves it: `getAsset` and
 * `getAssetProof` together, checked to be of one moment and to be that Card, Bubblegum's address of its tree and nonce.
 * `undefined` when they are not (read again: the indexer may not have caught up); a throw when the API cannot be asked.
 */
export async function fetchCompressedCard(input: {
  card: Address;
  das: DasCall;
  /** The tree's shape, read once from its account (`treeShapeOf`). */
  treeShape: (tree: Address) => Promise<TreeShape>;
}): Promise<CompressedCard | undefined> {
  const [asset, proof] = await Promise.all([
    input.das("getAsset", { id: input.card }),
    input.das("getAssetProof", { id: input.card }),
  ]);
  const tree = str(obj(proof)?.tree_id);
  if (!tree) return undefined;
  const read = readCompressedCard(asset, proof, await input.treeShape(address(tree)));
  if (!read || read.card !== input.card) return undefined;
  if ((await findCompressedCardAddress(read.tree, BigInt(read.leaf.nonce))) !== input.card) return undefined;
  return read;
}

/**
 * Whether an address holds no account of its own: none at all, or only lamports someone sent it (an empty account the
 * System program owns). A compressed Card's address is such an address, so it is read from the DAS API either way.
 */
export function holdsNoAccount(account: { owner: Address; data: Uint8Array } | null): boolean {
  return account === null || (account.owner === SYSTEM_PROGRAM_ADDRESS && account.data.length === 0);
}

export const SYSTEM_PROGRAM_ADDRESS = address("11111111111111111111111111111111");

function liveLeaf(asset: Json) {
  return (
    asset.interface === "MplBubblegumV2" &&
    obj(asset.compression)?.compressed === true &&
    asset.burnt === false
  );
}

/** A live Bubblegum V2 Card, with the same burn check as the proof reader. */
export function isLiveCompressedCard(card: Address, asset: unknown): boolean {
  const a = obj(asset);
  return a?.id === card && liveLeaf(a);
}

/** Whether a DAS `getAsset` answer is the Bubblegum V2 Card `card`. */
export function isCompressedCard(card: Address, asset: unknown): boolean {
  const a = obj(asset);
  return a?.id === card && a.interface === "MplBubblegumV2" && obj(a.compression)?.compressed === true;
}

/**
 * Why a split's confirmation cannot move this compressed Card, or undefined when it can: the program names the split as its
 * owner and delegate, Collector Crypt's tree and its collection, and Bubblegum refuses a frozen leaf.
 */
export function compressedHandoverRefusal(card: CompressedCard, split: Address): string | undefined {
  if (card.owner !== split) return "the split does not own it";
  if (card.delegate !== split) return "it has a delegate";
  if (card.locked) return "it is frozen or not transferable";
  if (card.tree !== COLLECTOR_CRYPT_TREE) return "it is in another tree than Collector Crypt's";
  if (card.collection !== COLLECTOR_CRYPT_CORE_COLLECTION) return "it is not in Collector Crypt's collection";
  return undefined;
}

/** Bubblegum V2's leaf flag for a Card no one can transfer again; nothing clears it. */
export const NON_TRANSFERABLE_FLAG = 4;

/**
 * A compressed Card the Custody can never move again, as `forfeit_lost_compressed` takes it: burned, owned by someone
 * else, or non-transferable. `leafNow` is the leaf as the tree holds it, `root` the root its proof was read against and
 * `proof` the proof's nodes below the canopy, at index `nonce`.
 */
export type LostCompressedCard = {
  card: Address;
  tree: Address;
  nonce: bigint;
  root: Uint8Array;
  leafNow: LeafNowArgs;
  proof: Address[];
};

/**
 * Whether the DAS API's `getAsset` and `getAssetProof` answers show Card `asset` lost to `custody`: a `LostCompressedCard`;
 * `"not-lost"` when the Custody owns it and can move it (frozen or not); `undefined` when the answers are not a V2 leaf,
 * not of one moment, not the tree's full depth or not at the nonce's index. A burned Card's proof is of an empty leaf:
 * the DAS API keeps answering `getAssetProof` for it (the reference indexer does not filter burned assets).
 */
export function readLostCompressedCard(
  asset: unknown,
  proof: unknown,
  shape: TreeShape,
  custody: Address,
): LostCompressedCard | "not-lost" | undefined {
  const a = obj(asset);
  const p = obj(proof);
  const compression = obj(a?.compression);
  const ownership = obj(a?.ownership);
  if (a?.interface !== "MplBubblegumV2" || compression?.compressed !== true) return undefined;
  const id = str(a.id);
  const tree = str(compression.tree);
  const nodes = Array.isArray(p?.proof) ? p.proof.map(str) : [];
  const nonce = compression.leaf_id;
  const nodeIndex = p?.node_index;
  const root = hash(p?.root);
  const leafHash = hash(p?.leaf);
  if (
    !id ||
    !tree ||
    p?.tree_id !== tree ||
    !root ||
    !leafHash ||
    typeof nonce !== "number" ||
    nodeIndex !== nonce + 2 ** shape.depth ||
    nodes.length !== shape.depth ||
    nodes.some((n) => n === undefined)
  ) {
    return undefined;
  }
  const proofNodes = (nodes as string[]).slice(0, shape.depth - shape.canopyDepth).map((n) => address(n));
  const lost = (leafNow: LeafNowArgs): LostCompressedCard => ({
    card: address(id),
    tree: address(tree),
    nonce: BigInt(nonce),
    root,
    leafNow,
    proof: proofNodes,
  });
  if (a.burnt === true) return leafHash.every((b) => b === 0) ? lost({ __kind: "Burned" }) : undefined;
  if (a.burnt !== false) return undefined;
  const owner = str(ownership?.owner);
  const assetHash = hash(compression.asset_hash);
  const dataHash = hash(compression.data_hash);
  const creatorHash = hash(compression.creator_hash);
  const collectionHash = hash(compression.collection_hash);
  const assetDataHash = hash(compression.asset_data_hash);
  const flags = compression.flags;
  if (
    !owner ||
    !assetHash ||
    leafHash.some((byte, i) => byte !== assetHash[i]) ||
    !dataHash ||
    !creatorHash ||
    !collectionHash ||
    !assetDataHash ||
    typeof flags !== "number"
  ) {
    return undefined;
  }
  if (owner === custody && (flags & NON_TRANSFERABLE_FLAG) === 0) return "not-lost";
  return lost({
    __kind: "Leaf",
    owner: address(owner),
    delegate: address(str(ownership?.delegate) ?? owner),
    dataHash,
    creatorHash,
    collectionHash,
    assetDataHash,
    flags,
  });
}

/**
 * Card `card` read from the DAS API to close its Loan as lost (`readLostCompressedCard`), checked to be that Card,
 * Bubblegum's address of its tree and nonce. A throw when the API cannot be asked.
 */
export async function fetchLostCompressedCard(input: {
  card: Address;
  custody: Address;
  das: DasCall;
  treeShape: (tree: Address) => Promise<TreeShape>;
}): Promise<LostCompressedCard | "not-lost" | undefined> {
  const [asset, proof] = await Promise.all([
    input.das("getAsset", { id: input.card }),
    input.das("getAssetProof", { id: input.card }),
  ]);
  const tree = str(obj(proof)?.tree_id);
  if (!tree) return undefined;
  const a = obj(asset);
  const id = str(a?.id);
  const nonce = obj(a?.compression)?.leaf_id;
  if (id !== input.card || typeof nonce !== "number") return undefined;
  if ((await findCompressedCardAddress(address(tree), BigInt(nonce))) !== input.card) return undefined;
  return readLostCompressedCard(asset, proof, await input.treeShape(address(tree)), input.custody);
}
