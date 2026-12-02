import { type Address, address, getAddressDecoder } from "@solana/kit";
import { parseCapabilities } from "./capabilities";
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

/** Read at finalized, like every table a Draw is checked against or an exit is built on: an entry from a fork cannot count. */
export async function loadSettleLookupTable(): Promise<Record<Address, Address[]>> {
  const { value } = await rpc
    .getAccountInfo(SETTLE_LOOKUP_TABLE, { commitment: "finalized", encoding: "base64" })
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
  // Not `fetchCapabilities`, which answers "no" for a server it could not ask: an exit on a Loan already open must not tell the
  // Player the Card cannot be borrowed against because of a network blip.
  const res = await fetchFn("/api/attest/capabilities", { cache: "no-store" }).catch(() => undefined);
  const body = res?.ok ? await res.json().catch(() => undefined) : undefined;
  if (body === undefined) throw new Error(TABLE_UNREADABLE);
  const { pnftTable } = parseCapabilities(body);
  if (!pnftTable) throw new Error("This Card cannot be borrowed against on this network yet.");
  const table = address(pnftTable);
  const { value } = await rpc.getAccountInfo(table, { commitment: "finalized", encoding: "base64" }).send();
  if (!value) throw new Error(TABLE_UNREADABLE);
  return { [table]: parseLookupTable(fromBase64(value.data[0])) };
}

const ALT_PROGRAM = "AddressLookupTab1e1111111111111111111111111";
/** `deactivation_slot` of a table nobody has deactivated: u64::MAX, at bytes 4..12. */
const ACTIVE = 2n ** 64n - 1n;

/**
 * The market table a Draw that carries a bet also looks addresses up in (ticket 46), read at `finalized` so an entry the Attestor
 * used cannot be one a fork takes back. It must be a lookup table and not deactivated; its entries are then whatever the chain
 * holds, and the Draw check compares every address they resolve to with the bet the Player chose.
 */
/** A lookup table account's entries, when it is a lookup table nobody has deactivated; refused otherwise. */
function activeTableEntries(account: { owner: string; data: readonly [string, string] } | null): Address[] {
  if (!account || account.owner !== ALT_PROGRAM) throw new Error(TABLE_UNREADABLE);
  const data = fromBase64(account.data[0]);
  if (data.length < META_SIZE) throw new Error(TABLE_UNREADABLE);
  const deactivation = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(4, true);
  if (deactivation !== ACTIVE) throw new Error(TABLE_UNREADABLE);
  return parseLookupTable(data);
}

export async function loadMarketTable(table: string): Promise<Record<Address, Address[]>> {
  const at = address(table);
  const { value } = await rpc.getAccountInfo(at, { commitment: "finalized", encoding: "base64" }).send();
  return { [at]: activeTableEntries(value) };
}

/**
 * Lookup tables another service named (Jupiter's, for a swap put in front of a Repay), read from the chain at finalized and
 * checked as the market table is: the transaction is compressed against what the chain holds, never a list in someone's answer.
 */
export async function loadLookupTables(tables: Address[]): Promise<Record<Address, Address[]>> {
  if (tables.length === 0) return {};
  const { value } = await rpc
    .getMultipleAccounts(tables, { commitment: "finalized", encoding: "base64" })
    .send();
  const out: Record<Address, Address[]> = {};
  tables.forEach((table, i) => {
    out[table] = activeTableEntries(value[i] ?? null);
  });
  return out;
}
