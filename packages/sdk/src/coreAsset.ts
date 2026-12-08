import { type Address, address, getAddressDecoder } from "@solana/kit";

export const MPL_CORE_PROGRAM_ADDRESS = address("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

const KEY_ASSET_V1 = 1;
const UPDATE_AUTHORITY_COLLECTION = 2;

/** The holder and the Collection of a Metaplex Core asset; `null` for anything that is not an asset of a collection. */
export function parseCoreAsset(data: Uint8Array): { holder: Address; collection: Address } | null {
  if (data.length < 66 || data[0] !== KEY_ASSET_V1 || data[33] !== UPDATE_AUTHORITY_COLLECTION) return null;
  const decoder = getAddressDecoder();
  return { holder: decoder.decode(data, 1), collection: decoder.decode(data, 34) };
}

const KEY_COLLECTION_V1 = 5;
const KEY_PLUGIN_HEADER_V1 = 3;
const KEY_PLUGIN_REGISTRY_V1 = 4;
const AUTHORITY_ADDRESS = 3;
const PLUGIN_FREEZE_DELEGATE = 1;
const PLUGIN_PERMANENT_FREEZE_DELEGATE = 5;

/**
 * Whether a Metaplex Core collection freezes every asset in it now: a freeze delegate of the collection says frozen. MPL
 * Core and Bubblegum V2 then refuse to move any Card of it (`CollectionIsFrozen`), though each Card's own account or
 * leaf shows nothing. `null` for an account that is not a collection this reader can read.
 */
export function coreCollectionFrozen(data: Uint8Array): boolean | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 0;
  const has = (n: number) => at + n <= data.length;
  const u8 = () => (has(1) ? data[at++] : undefined);
  const u32 = () => {
    if (!has(4)) return undefined;
    at += 4;
    return view.getUint32(at - 4, true);
  };
  const u64 = () => {
    if (!has(8)) return undefined;
    at += 8;
    return Number(view.getBigUint64(at - 8, true));
  };
  if (u8() !== KEY_COLLECTION_V1) return null;
  at += 32;
  for (let i = 0; i < 2; i++) {
    const length = u32();
    if (length === undefined) return null;
    at += length;
  }
  at += 8;
  if (at > data.length) return null;
  if (at === data.length) return false;
  if (u8() !== KEY_PLUGIN_HEADER_V1) return null;
  const registry = u64();
  if (registry === undefined) return null;
  at = registry;
  if (u8() !== KEY_PLUGIN_REGISTRY_V1) return null;
  const count = u32();
  if (count === undefined) return null;
  let frozen = false;
  for (let i = 0; i < count; i++) {
    const plugin = u8();
    const authority = u8();
    if (authority === AUTHORITY_ADDRESS) at += 32;
    const offset = u64();
    if (plugin === undefined || offset === undefined) return null;
    if (plugin !== PLUGIN_FREEZE_DELEGATE && plugin !== PLUGIN_PERMANENT_FREEZE_DELEGATE) continue;
    if (offset + 2 > data.length || data[offset] !== plugin) return null;
    frozen ||= data[offset + 1] !== 0;
  }
  return frozen;
}
