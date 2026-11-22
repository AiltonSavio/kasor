import { type Address, address, getAddressDecoder } from "@solana/kit";
import { fromBase64, rpc } from "./chain";

/** The lookup table that makes a Settle fit in one packet; created by ticket 06 and used by the Settle Bot. */
export const SETTLE_LOOKUP_TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");

const META_SIZE = 56;

/** The addresses a lookup table account holds, in order: 56 bytes of metadata, then 32 bytes per address. */
export function parseLookupTable(data: Uint8Array): Address[] {
  if (data.length < META_SIZE || (data.length - META_SIZE) % 32 !== 0) throw new Error("Not a lookup table");
  const decoder = getAddressDecoder();
  const out: Address[] = [];
  for (let at = META_SIZE; at < data.length; at += 32) out.push(decoder.decode(data.slice(at, at + 32)));
  return out;
}

export async function loadSettleLookupTable(): Promise<Record<Address, Address[]>> {
  const { value } = await rpc
    .getAccountInfo(SETTLE_LOOKUP_TABLE, { commitment: "confirmed", encoding: "base64" })
    .send();
  if (!value) throw new Error("The Settle lookup table is missing on this network");
  return { [SETTLE_LOOKUP_TABLE]: parseLookupTable(fromBase64(value.data[0])) };
}
