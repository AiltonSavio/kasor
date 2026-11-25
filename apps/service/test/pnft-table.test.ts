import { generateKeyPairSigner, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  createFrozenPnftLookupTable,
  planPnftTable,
  type TableCluster,
  TableError,
  type TableState,
} from "../src/pnft-table";
import { collectorCryptTableEntries } from "./pnft-fixtures";
import { USDC_MINT } from "./support";

const RENT_VAULT = collectorCryptTableEntries()[0];
if (!RENT_VAULT) throw new Error("the fixture has no entries");

/** A cluster that records what it was asked, and answers `read` with what the test says is on chain. */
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
    const made = await createFrozenPnftLookupTable({
      cluster: t.cluster,
      authority,
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    });
    expect(made.addresses).toEqual(plan);
    // create, one extend (the plan fits in twenty), the wait, then the freeze: each alone in its transaction
    expect(t.sent.map((s) => s.length)).toEqual([1, 1, 1]);
    expect(t.events.at(-2)).toBe("wait past 1000");
    expect(t.events.at(-1)).toBe("send 1");
  });

  it("fails loudly when the table is not frozen, is deactivated, or holds other addresses", async () => {
    const authority = await generateKeyPairSigner();
    const input = {
      authority,
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    };
    const plan = await planPnftTable(input);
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
      await expect(createFrozenPnftLookupTable({ ...input, cluster: t.cluster })).rejects.toThrow(TableError);
      await expect(
        createFrozenPnftLookupTable({ ...input, cluster: fakeCluster(read).cluster }),
      ).rejects.toThrow(message);
    }
  });
});
