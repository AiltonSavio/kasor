import { type Address, address, getAddressDecoder } from "@solana/kit";

export const CORE_PROGRAM = address("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

const KEY_ASSET_V1 = 1;
const UPDATE_AUTHORITY_COLLECTION = 2;

export function parseCoreAsset(data: Uint8Array): { holder: Address; collection: Address } | null {
  if (data.length < 66 || data[0] !== KEY_ASSET_V1 || data[33] !== UPDATE_AUTHORITY_COLLECTION) return null;
  const decoder = getAddressDecoder();
  return { holder: decoder.decode(data, 1), collection: decoder.decode(data, 34) };
}
