import { COLLECTOR_CRYPT_TREE, getCompressedLookupTableAddresses } from "@kasor/sdk";
import { type Address, generateKeyPairSigner, type Instruction, lamports } from "@solana/kit";
import { getAddressLookupTableEncoder } from "@solana-program/address-lookup-table";
import { describe, expect, it } from "vitest";
import {
  checkCompressedTable,
  checkPnftTable,
  createFrozenLookupTable,
  planCompressedTable,
  planPnftTable,
  type TableCluster,
  TableError,
  type TableState,
  tableStateOf,
} from "../src/pnft-table";
import { collectorCryptTableEntries } from "./pnft-fixtures";
import { USDC_MINT } from "./support";

const RENT_VAULT = collectorCryptTableEntries()[0];
if (!RENT_VAULT) throw new Error("the fixture has no entries");

function fakeCluster(onRead: (planned: TableState) => TableState | null) {
  const sent: Instruction[][] = [];
  const events: string[] = [];
  let created: { addresses: TableState["addresses"]; table: string } | undefined;
  const cluster: TableCluster = {
    recentSlot: async () => 1_000n,
    send: async (instructions) => {
      sent.push(instructions);
      events.push(`send ${instructions.length}`);
    },
    waitPast: async (slot) => {
      events.push(`wait past ${slot}`);
    },
    read: async () =>
      onRead({ addresses: created?.addresses ?? [], authority: null, deactivationSlot: 2n ** 64n - 1n }),
  };
  return { cluster, sent, events, remember: (c: typeof created) => (created = c) };
}

describe("making our own lookup table", () => {
  it("plans Collector Crypt's entries first, then ours, each address once", async () => {
    const plan = await planPnftTable({
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    });
    expect(plan.slice(0, 12)).toEqual(collectorCryptTableEntries());
    expect(new Set(plan).size).toBe(plan.length);
    expect(plan.length).toBeGreaterThan(12);
  });

  it("creates, extends one instruction at a time, waits a slot, freezes, then checks what is on chain", async () => {
    const authority = await generateKeyPairSigner();
    const plan = await planPnftTable({
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    });
    const t = fakeCluster((state) => ({ ...state, addresses: plan }));
    const made = await createFrozenLookupTable({ cluster: t.cluster, authority, addresses: plan });
    expect(made.addresses).toEqual(plan);
    expect(t.sent.map((s) => s.length)).toEqual([1, 1, 1]);
    expect(t.events.at(-2)).toBe("wait past 1000");
    expect(t.events.at(-1)).toBe("send 1");
  });

  it("fails loudly when the table is not frozen, is deactivated, or holds other addresses", async () => {
    const authority = await generateKeyPairSigner();
    const plan = await planPnftTable({
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    });
    const input = { authority, addresses: plan };
    const cases: [string, (s: TableState) => TableState | null, RegExp][] = [
      [
        "still has an authority",
        (s) => ({ ...s, addresses: plan, authority: authority.address }),
        /not frozen/,
      ],
      ["is deactivated", (s) => ({ ...s, addresses: plan, deactivationSlot: 5n }), /deactivated/],
      [
        "holds other addresses",
        (s) => ({ ...s, addresses: [...plan].reverse() }),
        /planned addresses in order/,
      ],
      ["holds fewer", (s) => ({ ...s, addresses: plan.slice(1) }), /planned addresses in order/],
      ["is not there", () => null, /was not found/],
    ];
    for (const [, read, message] of cases) {
      const t = fakeCluster(read);
      await expect(createFrozenLookupTable({ ...input, cluster: t.cluster })).rejects.toThrow(TableError);
      await expect(createFrozenLookupTable({ ...input, cluster: fakeCluster(read).cluster })).rejects.toThrow(
        message,
      );
    }
  });

  it("makes a compressed table, with the Quote's destinations last, that the start-up check accepts", async () => {
    const authority = await generateKeyPairSigner();
    const destination = (await generateKeyPairSigner()).address;
    const plan = await planCompressedTable({
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
      destinations: [destination],
    });
    expect(plan.slice(0, 12)).toEqual(collectorCryptTableEntries());
    expect(plan.at(-1)).toBe(destination);
    const t = fakeCluster((state) => ({ ...state, addresses: plan }));
    await createFrozenLookupTable({ cluster: t.cluster, authority, addresses: plan });
    await expect(
      checkCompressedTable(await t.cluster.read(destination), { usdcMint: USDC_MINT }),
    ).resolves.toBeUndefined();
  });
});

describe("checking our table when the Attestor and the Bot start", () => {
  async function ours() {
    return planPnftTable({
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    });
  }
  const frozen = (addresses: Address[]): TableState => ({
    addresses,
    authority: null,
    deactivationSlot: 2n ** 64n - 1n,
  });

  it("accepts a frozen, active table that holds what the program needs from it", async () => {
    await expect(checkPnftTable(frozen(await ours()), { usdcMint: USDC_MINT })).resolves.toBeUndefined();
  });

  it("refuses a table with an authority (as Collector Crypt's is), a deactivation, a missing table, or missing entries", async () => {
    const plan = await ours();
    const key = (await generateKeyPairSigner()).address;
    const cases: [TableState | null, RegExp][] = [
      [{ ...frozen(plan), authority: key }, /has an authority/],
      [{ ...frozen(plan), deactivationSlot: 7n }, /deactivated/],
      [null, /does not exist/],
      [frozen(plan.slice(0, 3)), /does not hold/],
    ];
    for (const [state, message] of cases) {
      await expect(checkPnftTable(state, { usdcMint: USDC_MINT })).rejects.toThrow(TableError);
      await expect(checkPnftTable(state, { usdcMint: USDC_MINT })).rejects.toThrow(message);
    }
  });
});

describe("checking our compressed table before using it", () => {
  const plan = () =>
    getCompressedLookupTableAddresses({
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
      destinations: [],
    });
  const frozenTable = (addresses: Address[]): TableState => ({
    authority: null,
    deactivationSlot: 2n ** 64n - 1n,
    addresses,
  });

  it("accepts a frozen, active table holding the program's accounts and Bubblegum's, whatever destinations follow", async () => {
    const addresses = await plan();
    await expect(
      checkCompressedTable(frozenTable(addresses), { usdcMint: USDC_MINT }),
    ).resolves.toBeUndefined();
    const destination = (await generateKeyPairSigner()).address;
    await expect(
      checkCompressedTable(frozenTable([...addresses, destination]), { usdcMint: USDC_MINT }),
    ).resolves.toBeUndefined();
  });

  it("refuses one with an authority, a deactivation, or without the tree, and names COMPRESSED_LOOKUP_TABLE", async () => {
    const addresses = await plan();
    const key = (await generateKeyPairSigner()).address;
    const cases: [TableState | null, RegExp][] = [
      [{ ...frozenTable(addresses), authority: key }, /COMPRESSED_LOOKUP_TABLE has an authority/],
      [{ ...frozenTable(addresses), deactivationSlot: 7n }, /COMPRESSED_LOOKUP_TABLE is deactivated/],
      [null, /COMPRESSED_LOOKUP_TABLE does not exist/],
      [frozenTable(addresses.filter((a) => a !== COLLECTOR_CRYPT_TREE)), /does not hold/],
    ];
    for (const [state, message] of cases)
      await expect(checkCompressedTable(state, { usdcMint: USDC_MINT })).rejects.toThrow(message);
  });
});

describe("reading the configured table's account", () => {
  const LOOKUP_TABLE_PROGRAM = "AddressLookupTab1e1111111111111111111111111" as Address;
  const tableBytes = (addresses: Address[]) =>
    new Uint8Array(
      getAddressLookupTableEncoder().encode({
        deactivationSlot: 2n ** 64n - 1n,
        lastExtendedSlot: 0n,
        lastExtendedSlotStartIndex: 0,
        authority: null,
        addresses,
      }),
    );
  const account = (owner: Address, data: Uint8Array) => ({
    exists: true as const,
    address: RENT_VAULT,
    programAddress: owner,
    data,
    executable: false,
    lamports: lamports(1n),
    space: BigInt(data.length),
  });

  it("reads a lookup table the lookup table program owns", () => {
    expect(tableStateOf(account(LOOKUP_TABLE_PROGRAM, tableBytes([RENT_VAULT])))).toEqual({
      addresses: [RENT_VAULT],
      authority: null,
      deactivationSlot: 2n ** 64n - 1n,
    });
  });

  it("answers null for a missing account", () => {
    expect(tableStateOf({ exists: false, address: RENT_VAULT })).toBeNull();
  });

  it("refuses an account with a table's bytes that another program owns, or one whose discriminator is not a table's", () => {
    const stranger = account(RENT_VAULT, tableBytes([RENT_VAULT]));
    expect(() => tableStateOf(stranger)).toThrow(TableError);
    expect(() => tableStateOf(stranger)).toThrow(/not owned by the Address Lookup Table program/);
    const uninitialized = tableBytes([RENT_VAULT]);
    uninitialized[0] = 0;
    expect(() => tableStateOf(account(LOOKUP_TABLE_PROGRAM, uninitialized))).toThrow(
      /not an initialized lookup table/,
    );
  });
});
