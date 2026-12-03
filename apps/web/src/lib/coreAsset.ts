import { type Address, getAddressDecoder } from "@solana/kit";
import { rpc } from "./chain";
import { CORE_PROGRAM } from "./config";

const KEY_ASSET_V1 = 1;
const UPDATE_AUTHORITY_COLLECTION = 2;

export function parseCoreAsset(data: Uint8Array): { holder: Address; collection: Address } | null {
  if (data.length < 66 || data[0] !== KEY_ASSET_V1 || data[33] !== UPDATE_AUTHORITY_COLLECTION) return null;
  const decoder = getAddressDecoder();
  return { holder: decoder.decode(data, 1), collection: decoder.decode(data, 34) };
}

export async function readCardCollection(card: Address): Promise<Address> {
  const { value } = await rpc.getAccountInfo(card, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value || value.owner !== CORE_PROGRAM)
    throw new Error("This Card cannot be read as a Collector Crypt Card on this network");
  const parsed = parseCoreAsset(Uint8Array.from(atob(value.data[0]), (c) => c.charCodeAt(0)));
  if (!parsed) throw new Error("The Card has no collection");
  return parsed.collection;
}
