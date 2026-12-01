// Ticket 46 review: a lookup table's newest entries can come from a fork that is not finalized. Every table a Draw is checked
// against, or an exit is built on, is read at finalized, so an index it resolves cannot be taken back.
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ reads: [] as { at: string; commitment?: string }[] }));

vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: {
    getAccountInfo: (at: string, config: { commitment?: string }) => ({
      send: async () => {
        hoisted.reads.push({ at, commitment: config?.commitment });
        const data = Buffer.alloc(56 + 32);
        data.writeBigUInt64LE(2n ** 64n - 1n, 4);
        return {
          value: {
            owner: "AddressLookupTab1e1111111111111111111111111",
            data: [data.toString("base64"), "base64"],
          },
        };
      },
    }),
  },
}));

import { loadMarketTable, loadPnftLookupTable, loadSettleLookupTable } from "../src/lib/lookupTable";

const TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";
beforeEach(() => {
  hoisted.reads = [];
  vi.stubGlobal("fetch", async () =>
    Response.json({ email: false, borrowing: true, pnft: true, pnftTable: TABLE }),
  );
});

describe("every lookup table a Draw or an exit uses", () => {
  it("is read at finalized: the Draw's own, the pNFT table and the market table", async () => {
    await loadSettleLookupTable();
    await loadPnftLookupTable();
    await loadMarketTable(TABLE);
    expect(hoisted.reads.map((r) => r.commitment)).toEqual(["finalized", "finalized", "finalized"]);
  });
});
