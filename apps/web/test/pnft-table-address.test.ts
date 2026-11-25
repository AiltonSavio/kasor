// The pNFT lookup table is one setting, on the server. The browser takes its address from the capabilities answer, so the
// table its Draw check and its exits use is always the one the Attestor compressed the Draw with.
import { address } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ asked: [] as string[], capabilities: undefined as unknown }));

vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: {
    getAccountInfo: (a: string) => ({
      send: async () => {
        hoisted.asked.push(a);
        return { value: { data: [Buffer.alloc(56 + 32).toString("base64"), "base64"] } };
      },
    }),
  },
  readDrawConfig: async () => ({}),
}));

import { parseCapabilities } from "../src/lib/capabilities";
import { loadDrawCheckDeps } from "../src/lib/drawCheck";
import { loadPnftLookupTable } from "../src/lib/lookupTable";

const SERVER_TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";

beforeEach(() => {
  hoisted.asked = [];
  hoisted.capabilities = { email: false, borrowing: true, pnft: true, pnftTable: SERVER_TABLE };
  vi.stubGlobal("fetch", async () => Response.json(hoisted.capabilities));
});

describe("the table address comes from the server", () => {
  it("is read from the capabilities answer", () => {
    expect(parseCapabilities({ pnft: true, pnftTable: SERVER_TABLE }).pnftTable).toBe(SERVER_TABLE);
    expect(parseCapabilities({ pnft: true, pnftTable: "not an address" }).pnftTable).toBeUndefined();
    expect(parseCapabilities({ pnft: true }).pnftTable).toBeUndefined();
  });

  it("is the table the browser loads, and the table its Draw check is given", async () => {
    const tables = await loadPnftLookupTable();
    expect(Object.keys(tables)).toEqual([SERVER_TABLE]);
    expect(hoisted.asked).toEqual([SERVER_TABLE]);
    const deps = await loadDrawCheckDeps(address("D99iUG9n5xhP35KE6mNDyfPzKXzyidT3D3q64iu4WfZx"), "pnft");
    expect(Object.keys(deps.lookupTables)).toEqual([SERVER_TABLE]);
  });

  it("follows the server when its answer changes", async () => {
    hoisted.capabilities = {
      email: false,
      borrowing: true,
      pnft: true,
      pnftTable: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
    };
    expect(Object.keys(await loadPnftLookupTable())).toEqual([
      "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
    ]);
  });

  it("is a try-again sentence, not a claim about the Card, when the server could not be asked", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    await expect(loadPnftLookupTable()).rejects.toThrow(/Try again in a moment/);
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 }));
    await expect(loadPnftLookupTable()).rejects.toThrow(/Try again in a moment/);
    expect(hoisted.asked).toEqual([]);
  });

  it("is a plain sentence, and no read of the chain, when the server names none", async () => {
    hoisted.capabilities = { email: false, borrowing: true, pnft: false };
    await expect(loadPnftLookupTable()).rejects.toThrow(/cannot be borrowed against/);
    expect(hoisted.asked).toEqual([]);
  });
});
