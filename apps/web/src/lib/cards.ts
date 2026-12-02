import { type Address, address, getAddressDecoder } from "@solana/kit";
import { fetchLegacyLending } from "./capabilities";
import { CcError, checkBody } from "./cc";
import { fromBase64, rpc } from "./chain";
import { COLLECTION, CORE_PROGRAM } from "./config";
import { shareInFlight } from "./inFlight";
import { fetchOwnedPnfts, type OwnedPnft } from "./pnftCards";

/** The part of a Metaplex Core asset account the app reads: its owner, collection, name and metadata URI. */
export type CoreAsset = {
  address: Address;
  owner: Address;
  collection: Address | undefined;
  name: string;
  uri: string;
};

const addressDecoder = getAddressDecoder();

function readString(data: Uint8Array, offset: number): { value: string; next: number } {
  const length = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
  const start = offset + 4;
  return { value: new TextDecoder().decode(data.slice(start, start + length)), next: start + length };
}

/** Parses a Core `AssetV1` account (key 1): owner, update authority, name, URI. Undefined for any other account. */
export function parseCoreAsset(assetAddress: Address, data: Uint8Array): CoreAsset | undefined {
  if (data[0] !== 1) return undefined;
  const owner = addressDecoder.decode(data.slice(1, 33));
  const authorityKind = data[33];
  let offset = 34;
  let collection: Address | undefined;
  if (authorityKind === 1 || authorityKind === 2) {
    const key = addressDecoder.decode(data.slice(offset, offset + 32));
    if (authorityKind === 2) collection = key;
    offset += 32;
  }
  const name = readString(data, offset);
  const uri = readString(data, name.next);
  return { address: assetAddress, owner, collection, name: name.value, uri: uri.value };
}

/** A Card a wallet holds, of any standard the app can show. */
export type OwnedCard = {
  address: Address;
  owner: Address;
  name: string;
  uri: string;
  standard: "core" | "pnft" | "legacy";
  /** False for a Card that can be kept and sold back but not borrowed against. */
  borrowable: boolean;
};

export type OwnedCardReaders = {
  core: (owner: Address) => Promise<CoreAsset[]>;
  /** The pNFTs and legacy NFTs, the latter borrowable only when `legacyLending` is true. */
  pnft: (owner: Address, legacyLending: boolean) => Promise<OwnedPnft[]>;
  /** Whether new Draws against legacy NFT Cards are open now. */
  legacyLending?: () => Promise<boolean>;
};

/** Every Collector Crypt Card a wallet holds: Core assets, programmable NFTs and legacy NFTs, read together. */
export async function fetchOwnedCards(
  owner: Address,
  readers: OwnedCardReaders = {
    core: fetchOwnedCoreAssets,
    pnft: (o, legacyLending) => fetchOwnedPnfts(o, undefined, legacyLending),
    legacyLending: fetchLegacyLending,
  },
): Promise<OwnedCard[]> {
  const [core, pnft] = await Promise.all([
    readers.core(owner),
    (async () => readers.pnft(owner, (await readers.legacyLending?.()) ?? false))(),
  ]);
  return [
    ...core.map(
      (a): OwnedCard => ({
        address: a.address,
        owner: a.owner,
        name: a.name,
        uri: a.uri,
        standard: "core",
        borrowable: true,
      }),
    ),
    ...pnft,
  ];
}

/** The Core assets a wallet owns that belong to Collector Crypt's collection. */
export async function fetchOwnedCoreAssets(owner: Address): Promise<CoreAsset[]> {
  const accounts = await rpc
    .getProgramAccounts(CORE_PROGRAM, {
      commitment: "confirmed",
      encoding: "base64",
      dataSlice: { offset: 0, length: 400 },
      filters: [{ memcmp: { offset: 1n, bytes: owner as never, encoding: "base58" } }],
    })
    .send();
  return accounts.flatMap(({ pubkey, account }) => {
    const asset = parseCoreAsset(address(pubkey), fromBase64(account.data[0]));
    return asset && asset.collection === COLLECTION ? [asset] : [];
  });
}

/** The image of a Card from its metadata JSON, which is where Collector Crypt keeps it. */
export function parseCardImage(metadata: unknown): string | undefined {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const image = (metadata as { image?: unknown }).image;
  return typeof image === "string" && image.length > 0 ? image : undefined;
}

/** How long a Card's metadata may take before its row is drawn without a picture. */
export const CARD_IMAGE_TIMEOUT_MS = 6_000;
const IMAGE_OF = (uri: string) => `card-margin:image:${uri}`;

type ImageStorage = Pick<Storage, "getItem" | "setItem">;
/** Only an address that names its own content is remembered: what another host serves at an address can change. */
const imageStorage = (uri: string, given?: ImageStorage): ImageStorage | undefined =>
  uri.startsWith("https://arweave.net/")
    ? (given ?? (typeof localStorage === "undefined" ? undefined : localStorage))
    : undefined;

/** The image address this browser already read from the metadata at `uri`, without asking anyone. */
export function cachedCardImage(uri: string, storage?: ImageStorage): string | undefined {
  try {
    return imageStorage(uri, storage)?.getItem(IMAGE_OF(uri)) ?? undefined;
  } catch {
    // storage can be blocked: the metadata is read each time
    return undefined;
  }
}

/**
 * The address of a Card's image, from the metadata its `uri` names. Metadata on Arweave never changes (its address names its
 * content), so that answer is kept in this browser and a second visit does not ask again; and any host is given six seconds, after which the
 * Card is shown without its picture rather than not at all. (Seeker run 2026-11-27: one metadata read took 78 s, and Your
 * Cards showed nothing but its loading rows for all of it.) Never throws.
 */
export async function fetchCardImage(
  uri: string,
  deps: {
    fetch?: typeof fetch;
    storage?: ImageStorage;
    timeoutMs?: number;
  } = {},
): Promise<string | undefined> {
  const storage = imageStorage(uri, deps.storage);
  const kept = cachedCardImage(uri, deps.storage);
  if (kept) return kept;
  try {
    const res = await (deps.fetch ?? fetch)(uri, {
      signal: AbortSignal.timeout(deps.timeoutMs ?? CARD_IMAGE_TIMEOUT_MS),
    });
    const image = res.ok ? parseCardImage(await res.json()) : undefined;
    if (image) {
      try {
        storage?.setItem(IMAGE_OF(uri), image);
      } catch {
        // not remembered
      }
    }
    return image;
  } catch {
    return undefined;
  }
}

const readingPictures = new Map<string, Promise<string | undefined>>();

/**
 * The address of a Card's picture from Collector Crypt's own record of it, read through our server (which keeps a record
 * for a few minutes): the address a pull gives, on Collector Crypt's CDN. Requests for the same Card at the same moment
 * share one read. Undefined when the record names none or cannot be read. Never throws.
 */
export function fetchRecordPicture(
  card: string,
  deps: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<string | undefined> {
  return shareInFlight(readingPictures, card, async () => {
    try {
      const res = await (deps.fetch ?? fetch)(`/api/cards/${card}/picture`, {
        signal: AbortSignal.timeout(deps.timeoutMs ?? CARD_IMAGE_TIMEOUT_MS),
      });
      const image = res.ok ? ((await res.json()) as { imageUrl?: unknown }).imageUrl : undefined;
      return typeof image === "string" && image.length > 0 ? image : undefined;
    } catch {
      return undefined;
    }
  });
}

export type BulkBuyback =
  | { available: true; price: bigint; expiresAt: Date | undefined }
  | { available: false };

/** Reads the `results` of `POST /api/buyback/available/bulk` into a map by Card address. */
export function parseBulkAvailable(status: number, body: unknown): Map<string, BulkBuyback> {
  const json = checkBody(status, body, "buyback/available/bulk");
  const results = json.results;
  if (!Array.isArray(results)) throw new CcError("Unexpected buyback/available/bulk response", 502);
  const map = new Map<string, BulkBuyback>();
  for (const entry of results) {
    const r = entry as Record<string, unknown>;
    if (typeof r.nftAddress !== "string" || r.error !== undefined) continue;
    if (r.available === true && (typeof r.amount === "number" || typeof r.amount === "string")) {
      map.set(r.nftAddress, {
        available: true,
        price: BigInt(r.amount),
        expiresAt: typeof r.buybackExpiresAt === "string" ? new Date(r.buybackExpiresAt) : undefined,
      });
    } else {
      map.set(r.nftAddress, { available: false });
    }
  }
  return map;
}

/**
 * Cards in the wallet that still need a decision: a buyback is available and no Loan exists for them. A Card that
 * was sold back, is past its Buyback Window or sits in a Loan is left out.
 */
export function selectHeld<T extends { address: Address }>(
  owned: T[],
  loanCards: ReadonlySet<string>,
  buybacks: ReadonlyMap<string, BulkBuyback>,
): { asset: T; price: bigint; expiresAt: Date | undefined }[] {
  return owned.flatMap((asset) => {
    const b = buybacks.get(asset.address);
    if (!b?.available || loanCards.has(asset.address)) return [];
    return [{ asset, price: b.price, expiresAt: b.expiresAt }];
  });
}
