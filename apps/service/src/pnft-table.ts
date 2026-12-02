import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  findConfigPda,
  findPoolAuthorityPda,
  findPoolTokenAddress,
  getCreateLookupTableInstructions,
  getPnftLookupTableAddresses,
  type LookupTables,
} from "@card-margin/sdk";
import type { Address, Instruction, MaybeEncodedAccount, TransactionSigner } from "@solana/kit";
import {
  ADDRESS_LOOKUP_TABLE_DISCRIMINATOR,
  ADDRESS_LOOKUP_TABLE_PROGRAM_ADDRESS,
  decodeAddressLookupTable,
  getFreezeLookupTableInstruction,
} from "@solana-program/address-lookup-table";

/** What a lookup table holds on chain. `authority` is null once it was frozen; `deactivationSlot` is u64::MAX while active. */
export interface TableState {
  addresses: Address[];
  authority: Address | null;
  deactivationSlot: bigint;
}

/** The cluster, as far as making our table needs it. The script backs it with an RPC, the tests with LiteSVM. */
export interface TableCluster {
  /** A recent slot, for the table's address. */
  recentSlot(): Promise<bigint>;
  /** Sends one transaction signed and paid for by the authority, and returns when it is confirmed. */
  send(instructions: Instruction[]): Promise<void>;
  /** Returns when the slot has moved on from `slot`: a table's entries are usable from the slot after they were added. */
  waitPast(slot: bigint): Promise<void>;
  read(table: Address): Promise<TableState | null>;
}

export class TableError extends Error {}

/** `deactivation_slot` of a lookup table nobody has deactivated. */
export const U64_MAX = 2n ** 64n - 1n;

/** The addresses our table will hold, in order: Collector Crypt's entries for the cluster, then ours, without repeats. */
export const planPnftTable = getPnftLookupTableAddresses;

/**
 * Creates our own lookup table for the pNFT transactions, fills it, freezes it and checks what is on chain: the same
 * addresses in the same order, no authority (so nobody can change or deactivate it), not deactivated. Collector Crypt's own
 * table has a live authority, so we keep a copy; the Attestor and the Bot load this one. Returns the table's address, to be
 * set as `PNFT_LOOKUP_TABLE`.
 */
export async function createFrozenPnftLookupTable(input: {
  cluster: TableCluster;
  authority: TransactionSigner;
  /** The entries of Collector Crypt's lookup table for this cluster (12 on devnet). */
  collectorCryptEntries: Address[];
  usdcMint: Address;
  rentVault: Address;
}): Promise<{ table: Address; addresses: Address[] }> {
  const { cluster, authority } = input;
  const addresses = await planPnftTable({
    collectorCryptEntries: input.collectorCryptEntries,
    usdcMint: input.usdcMint,
    rentVault: input.rentVault,
  });
  const recentSlot = await cluster.recentSlot();
  const { lookupTable, instructions } = await getCreateLookupTableInstructions({
    authority,
    payer: authority,
    recentSlot,
    addresses,
  });
  // One instruction to a transaction: the extend of twenty addresses alone is most of a packet.
  for (const instruction of instructions) await cluster.send([instruction]);
  await cluster.waitPast(recentSlot);
  await cluster.send([getFreezeLookupTableInstruction({ address: lookupTable, authority })]);

  const found = await cluster.read(lookupTable);
  if (!found) throw new TableError(`the table ${lookupTable} was not found after it was made`);
  if (found.authority !== null)
    throw new TableError(
      `the table ${lookupTable} still has an authority (${found.authority}): it was not frozen`,
    );
  if (found.deactivationSlot !== U64_MAX) throw new TableError(`the table ${lookupTable} is deactivated`);
  if (found.addresses.length !== addresses.length || found.addresses.some((a, i) => a !== addresses[i])) {
    throw new TableError(`the table ${lookupTable} does not hold the planned addresses in order`);
  }
  return { table: lookupTable, addresses };
}

/**
 * The configured table's account as a table, or null when it does not exist. An account that another program owns, or whose
 * first byte does not say "initialized lookup table", is refused even when its bytes decode as one: the runtime resolves only
 * a real table, so a look-alike would pass the checks below and then fail every transaction compiled against it.
 */
export function tableStateOf(account: MaybeEncodedAccount): TableState | null {
  if (!account.exists) return null;
  if (account.programAddress !== ADDRESS_LOOKUP_TABLE_PROGRAM_ADDRESS)
    throw new TableError(
      `PNFT_LOOKUP_TABLE is not owned by the Address Lookup Table program (owner ${account.programAddress})`,
    );
  const { data } = decodeAddressLookupTable(account);
  if (data.discriminator !== ADDRESS_LOOKUP_TABLE_DISCRIMINATOR)
    throw new TableError("PNFT_LOOKUP_TABLE is not an initialized lookup table");
  return {
    addresses: [...data.addresses],
    authority: data.authority.__option === "Some" ? data.authority.value : null,
    deactivationSlot: data.deactivationSlot,
  };
}

/** The tables map the Attestor and the Bot give their builders. */
export const asLookupTables = (table: Address, addresses: Address[]): LookupTables => ({
  [table]: addresses,
});

/**
 * What the Attestor and the Bot check about the table they were told to use, before they use it: it exists, has no authority
 * (so nobody can change or deactivate it, as Collector Crypt's own table can be), is not deactivated, and holds what the
 * program's accounts need from it. A table that lacks Collector Crypt's entries is not refused here: a transaction that then
 * does not fit is measured and refused before it is signed or sent.
 */
export async function checkPnftTable(state: TableState | null, input: { usdcMint: Address }): Promise<void> {
  if (!state) throw new TableError("PNFT_LOOKUP_TABLE does not exist on this cluster");
  if (state.authority !== null)
    throw new TableError(
      `PNFT_LOOKUP_TABLE has an authority (${state.authority}): it can be changed or deactivated, so it is not ours alone. Make a frozen one with create-pnft-lookup-table`,
    );
  if (state.deactivationSlot !== U64_MAX) throw new TableError("PNFT_LOOKUP_TABLE is deactivated");
  const [[config], [poolAuthority]] = await Promise.all([findConfigPda(), findPoolAuthorityPda()]);
  const needed = [
    CARD_MARGIN_PROGRAM_ADDRESS,
    config,
    poolAuthority,
    await findPoolTokenAddress(input.usdcMint),
  ];
  const missing = needed.filter((a) => !state.addresses.includes(a));
  if (missing.length > 0)
    throw new TableError(
      `PNFT_LOOKUP_TABLE does not hold the program's own accounts (${missing.join(", ")})`,
    );
}
