import { type Address, address, getAddressDecoder } from "@solana/kit";
import { parseCapabilities } from "./capabilities";
import { fromBase64, rpc } from "./chain";

export const SETTLE_LOOKUP_TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");

export const TABLE_UNREADABLE =
  "We could not read what this network needs to send that transaction. Try again in a moment.";

const META_SIZE = 56;

export function parseLookupTable(data: Uint8Array): Address[] {
  if (data.length < META_SIZE || (data.length - META_SIZE) % 32 !== 0) throw new Error(TABLE_UNREADABLE);
  const decoder = getAddressDecoder();
  const out: Address[] = [];
  for (let at = META_SIZE; at < data.length; at += 32) out.push(decoder.decode(data.slice(at, at + 32)));
  return out;
}

export async function loadSettleLookupTable(): Promise<Record<Address, Address[]>> {
  const { value } = await rpc
    .getAccountInfo(SETTLE_LOOKUP_TABLE, { commitment: "finalized", encoding: "base64" })
    .send();
  if (!value) throw new Error(TABLE_UNREADABLE);
  return { [SETTLE_LOOKUP_TABLE]: parseLookupTable(fromBase64(value.data[0])) };
}

export async function loadPnftLookupTable(
  fetchFn: typeof fetch = fetch,
): Promise<Record<Address, Address[]>> {
  return loadOurTable("pnftTable", fetchFn);
}

/** Our compressed table, named by the server's capabilities while it is usable: a compressed Draw or Settle needs it. */
export async function loadCompressedLookupTable(
  fetchFn: typeof fetch = fetch,
): Promise<Record<Address, Address[]>> {
  return loadOurTable("compressedTable", fetchFn);
}

async function loadOurTable(
  which: "pnftTable" | "compressedTable",
  fetchFn: typeof fetch,
): Promise<Record<Address, Address[]>> {
  const res = await fetchFn("/api/attest/capabilities", { cache: "no-store" }).catch(() => undefined);
  const body = res?.ok ? await res.json().catch(() => undefined) : undefined;
  if (body === undefined) throw new Error(TABLE_UNREADABLE);
  const named = parseCapabilities(body)[which];
  if (!named) throw new Error("This Card cannot be borrowed against on this network yet.");
  const table = address(named);
  const { value } = await rpc.getAccountInfo(table, { commitment: "finalized", encoding: "base64" }).send();
  if (!value) throw new Error(TABLE_UNREADABLE);
  return { [table]: parseLookupTable(fromBase64(value.data[0])) };
}

const ALT_PROGRAM = "AddressLookupTab1e1111111111111111111111111";
const ACTIVE = 2n ** 64n - 1n;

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
