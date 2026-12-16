import { type Address, address, getAddressDecoder } from "@solana/kit";
import { CcError, checkBody } from "./cc";
import { fromBase64, rpc } from "./chain";
import { fetchOwnedCompressedCards, type OwnedCompressed } from "./compressedCards";
import { COLLECTION, CORE_PROGRAM } from "./config";
import { shareInFlight } from "./inFlight";
import { fetchOwnedPnfts, type OwnedPnft } from "./pnftCards";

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

export type OwnedCard = {
  address: Address;
  owner: Address;
  name: string;
  uri: string;
  standard: "core" | "pnft" | "legacy" | "compressed";
  borrowable: boolean;
};

export type OwnedCardReaders = {
  core: (owner: Address) => Promise<CoreAsset[]>;
  pnft: (owner: Address, legacyLending: boolean) => Promise<OwnedPnft[]>;
  legacyLending?: () => Promise<boolean>;
  /** The DAS API's compressed Cards; none when left out. */
  compressed?: (owner: Address, lending: boolean) => Promise<OwnedCompressed[]>;
  compressedLending?: () => Promise<boolean>;
};

/** Include every supported standard in the record, regardless of today's lending switches. */
export function ownedCardReaders(): OwnedCardReaders {
  return {
    core: fetchOwnedCoreAssets,
    pnft: (owner) => fetchOwnedPnfts(owner, undefined, true),
    compressed: (owner) => fetchOwnedCompressedCards(owner, true),
  };
}

export async function fetchOwnedCards(owner: Address, readers: OwnedCardReaders): Promise<OwnedCard[]> {
  const [core, pnft, compressed] = await Promise.all([
    readers.core(owner),
    (async () => readers.pnft(owner, (await readers.legacyLending?.()) ?? false))(),
    // The DAS API is a second provider: when it cannot be asked, the other Cards are still listed.
    (async () => {
      if (!readers.compressed) return [];
      try {
        return await readers.compressed(owner, (await readers.compressedLending?.()) ?? false);
      } catch {
        return [];
      }
    })(),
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
    ...compressed,
  ];
}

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

export function parseCardImage(metadata: unknown): string | undefined {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const image = (metadata as { image?: unknown }).image;
  return typeof image === "string" && image.length > 0 ? image : undefined;
}

export const CARD_IMAGE_TIMEOUT_MS = 6_000;
const IMAGE_OF = (uri: string) => `kasor:image:${uri}`;

type ImageStorage = Pick<Storage, "getItem" | "setItem">;
const imageStorage = (uri: string, given?: ImageStorage): ImageStorage | undefined =>
  uri.startsWith("https://arweave.net/")
    ? (given ?? (typeof localStorage === "undefined" ? undefined : localStorage))
    : undefined;

export function cachedCardImage(uri: string, storage?: ImageStorage): string | undefined {
  try {
    return imageStorage(uri, storage)?.getItem(IMAGE_OF(uri)) ?? undefined;
  } catch {
    return undefined;
  }
}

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
      } catch {}
    }
    return image;
  } catch {
    return undefined;
  }
}

const readingPictures = new Map<string, Promise<string | undefined>>();

export function fetchRecordPicture(
  card: string,
  deps: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<string | undefined> {
  return shareInFlight(readingPictures, card, async () => {
    try {
      const res = await (deps.fetch ?? fetch)(`/api/cards/${card}/picture`, {
        cache: "no-cache",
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
  /** `paused`: the buyback's allowance cannot pay this price now, as Kasor's server read it; it is not offered. */
  { available: true; price: bigint; expiresAt: Date | undefined; paused?: true } | { available: false };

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
        ...(r.salePaused === true ? { paused: true as const } : {}),
      });
    } else {
      map.set(r.nftAddress, { available: false });
    }
  }
  return map;
}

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
