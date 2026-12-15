import { parseCoreAsset } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { rpc } from "./chain";
import { CORE_PROGRAM } from "./config";

export { parseCoreAsset };

export async function readCardCollection(card: Address): Promise<Address> {
  const { value } = await rpc.getAccountInfo(card, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value || value.owner !== CORE_PROGRAM)
    throw new Error("This Card cannot be read as one of the vault's Cards on this network");
  const parsed = parseCoreAsset(Uint8Array.from(atob(value.data[0]), (c) => c.charCodeAt(0)));
  if (!parsed) throw new Error("The Card has no collection");
  return parsed.collection;
}
