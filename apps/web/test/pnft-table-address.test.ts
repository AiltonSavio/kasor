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

import { capabilitiesRead, lendingReaders, parseCapabilities } from "../src/lib/data/capabilities";
import { pageDataClient } from "../src/lib/data/client";
import { loadDrawCheckDeps } from "../src/lib/drawCheck";
import { browserExitChain } from "../src/lib/exitChain";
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

it.each(["Exit", "Draw", "Card check"] as const)(
  "%s asks independently while a screen request is failing",
  async (action) => {
    vi.stubGlobal("window", {});
    const client = pageDataClient();
    const read = capabilitiesRead();
    const answer = { borrowing: action !== "Exit", legacy: true, pnftTable: SERVER_TABLE };
    let fail!: () => void;
    const pending = new Promise<Response>((resolve) => {
      fail = () => resolve(new Response(null, { status: 503 }));
    });
    const ask = vi.fn(async () => Response.json(answer)).mockReturnValueOnce(pending);
    vi.stubGlobal("fetch", ask);
    try {
      const screen = client.prefetchQuery(read);
      const result =
        action === "Exit"
          ? browserExitChain.lookupTableFor("pnft")
          : action === "Draw"
            ? loadDrawCheckDeps(address("D99iUG9n5xhP35KE6mNDyfPzKXzyidT3D3q64iu4WfZx"), "pnft").then(
                (deps) => deps.lookupTables,
              )
            : lendingReaders().legacyLending();
      fail();
      await screen;
      await expect(result).resolves.toEqual(
        action === "Card check" ? true : { [SERVER_TABLE]: expect.any(Array) },
      );
      expect(ask).toHaveBeenCalledTimes(2);
      expect(client.getQueryData(read.queryKey)).toMatchObject(answer);
    } finally {
      client.clear();
      vi.unstubAllGlobals();
    }
  },
);
