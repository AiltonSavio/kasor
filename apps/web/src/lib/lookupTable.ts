import { type Address, address, getAddressDecoder } from "@solana/kit";
import { fetchCapabilities } from "./capabilities";
import { fromBase64, rpc } from "./chain";

/** The lookup table that makes a Settle fit in one packet; created by ticket 06 and used by the Settle Bot. */
export const SETTLE_LOOKUP_TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");

/** What a Player reads when a table the app needs is missing or is not what it expects. */
export const TABLE_UNREADABLE =
  "We could not read what this network needs to send that transaction. Try again in a moment.";

const META_SIZE = 56;

/** The addresses a lookup table account holds, in order: 56 bytes of metadata, then 32 bytes per address. */
export function parseLookupTable(data: Uint8Array): Address[] {
  if (data.length < META_SIZE || (data.length - META_SIZE) % 32 !== 0) throw new Error(TABLE_UNREADABLE);
  const decoder = getAddressDecoder();
  const out: Address[] = [];
  for (let at = META_SIZE; at < data.length; at += 32) out.push(decoder.decode(data.slice(at, at + 32)));
  return out;
}

export async function loadSettleLookupTable(): Promise<Record<Address, Address[]>> {
  const { value } = await rpc
    .getAccountInfo(SETTLE_LOOKUP_TABLE, { commitment: "confirmed", encoding: "base64" })
    .send();
  if (!value) throw new Error(TABLE_UNREADABLE);
  return { [SETTLE_LOOKUP_TABLE]: parseLookupTable(fromBase64(value.data[0])) };
}

/**
 * Our own lookup table for the pNFT transactions (Collector Crypt's entries copied beside ours, so a table of theirs that is
 * deactivated cannot stop us). Its address is a setting of the server alone: the browser reads it from the capabilities
 * answer, so the table it checks a Draw against and builds an exit with is the one the Attestor compressed the Draw with.
 */
export async function loadPnftLookupTable(
  fetchFn: typeof fetch = fetch,
): Promise<Record<Address, Address[]>> {
  const { pnftTable } = await fetchCapabilities(fetchFn);
  if (!pnftTable) throw new Error("This Card cannot be borrowed against on this network yet.");
  const table = address(pnftTable);
  const { value } = await rpc.getAccountInfo(table, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value) throw new Error(TABLE_UNREADABLE);
  return { [table]: parseLookupTable(fromBase64(value.data[0])) };
}
