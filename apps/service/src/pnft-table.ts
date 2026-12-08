import {
  ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
  BUBBLEGUM_PROGRAM_ADDRESS,
  COLLECTOR_CRYPT_CORE_COLLECTION,
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_CONFIG,
  findConfigPda,
  findPoolAuthorityPda,
  findPoolTokenAddress,
  getCompressedLookupTableAddresses,
  getCreateLookupTableInstructions,
  getPnftLookupTableAddresses,
  KASOR_PROGRAM_ADDRESS,
  type LookupTables,
  NOOP_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import type { Address, Instruction, MaybeEncodedAccount, TransactionSigner } from "@solana/kit";
import {
  ADDRESS_LOOKUP_TABLE_DISCRIMINATOR,
  ADDRESS_LOOKUP_TABLE_PROGRAM_ADDRESS,
  decodeAddressLookupTable,
  getFreezeLookupTableInstruction,
} from "@solana-program/address-lookup-table";

export interface TableState {
  addresses: Address[];
  authority: Address | null;
  deactivationSlot: bigint;
}

export interface TableCluster {
  recentSlot(): Promise<bigint>;
  send(instructions: Instruction[]): Promise<void>;
  waitPast(slot: bigint): Promise<void>;
  read(table: Address): Promise<TableState | null>;
}

export class TableError extends Error {}

export const U64_MAX = 2n ** 64n - 1n;

export const planPnftTable = getPnftLookupTableAddresses;
export const planCompressedTable = getCompressedLookupTableAddresses;

/** Creates a lookup table of `addresses`, in order, freezes it, and checks on chain that it holds exactly them. */
export async function createFrozenLookupTable(input: {
  cluster: TableCluster;
  authority: TransactionSigner;
  addresses: Address[];
}): Promise<{ table: Address; addresses: Address[] }> {
  const { cluster, authority, addresses } = input;
  const recentSlot = await cluster.recentSlot();
  const { lookupTable, instructions } = await getCreateLookupTableInstructions({
    authority,
    payer: authority,
    recentSlot,
    addresses,
  });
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

export const asLookupTables = (table: Address, addresses: Address[]): LookupTables => ({
  [table]: addresses,
});

export async function checkPnftTable(state: TableState | null, input: { usdcMint: Address }): Promise<void> {
  await checkOurTable(state, {
    ...input,
    name: "PNFT_LOOKUP_TABLE",
    remedy: "Make a frozen one with create-pnft-lookup-table",
  });
}

/**
 * Our compressed table (`getCompressedLookupTableAddresses`): the checks of our pNFT table, and Bubblegum's programs and
 * Collector Crypt's tree, config and collection, without which a compressed Draw or Settle does not fit. The destinations it
 * also holds follow Collector Crypt's policy, so they are not checked.
 */
export async function checkCompressedTable(
  state: TableState | null,
  input: { usdcMint: Address },
): Promise<void> {
  await checkOurTable(state, {
    ...input,
    name: "COMPRESSED_LOOKUP_TABLE",
    remedy: "Make a frozen one with create-compressed-lookup-table",
    alsoHolds: [
      BUBBLEGUM_PROGRAM_ADDRESS,
      ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
      NOOP_PROGRAM_ADDRESS,
      COLLECTOR_CRYPT_TREE,
      COLLECTOR_CRYPT_TREE_CONFIG,
      COLLECTOR_CRYPT_CORE_COLLECTION,
    ],
  });
}

async function checkOurTable(
  state: TableState | null,
  input: { usdcMint: Address; name: string; remedy: string; alsoHolds?: Address[] },
): Promise<void> {
  const { name } = input;
  if (!state) throw new TableError(`${name} does not exist on this cluster`);
  if (state.authority !== null)
    throw new TableError(
      `${name} has an authority (${state.authority}): it can be changed or deactivated, so it is not ours alone. ${input.remedy}`,
    );
  if (state.deactivationSlot !== U64_MAX) throw new TableError(`${name} is deactivated`);
  const [[config], [poolAuthority]] = await Promise.all([findConfigPda(), findPoolAuthorityPda()]);
  const needed = [
    KASOR_PROGRAM_ADDRESS,
    config,
    poolAuthority,
    await findPoolTokenAddress(input.usdcMint),
    ...(input.alsoHolds ?? []),
  ];
  const missing = needed.filter((a) => !state.addresses.includes(a));
  if (missing.length > 0)
    throw new TableError(`${name} does not hold the accounts it is for (${missing.join(", ")})`);
}
