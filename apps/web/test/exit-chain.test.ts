import type { ExitRefusal, ExitResult } from "@kasor/sdk";
import { address, getAddressEncoder } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  account: null as { owner: string; data: [string, string] } | null,
  tables: [] as ({ owner: string; data: [string, string] } | null)[],
  simulation: { err: null, logs: [] } as { err: unknown; logs: string[] },
  asked: [] as { method: string; address?: unknown; commitment?: string }[],
  capabilitiesTable: "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8" as string | null,
}));

vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: {
    getAccountInfo: (asked: string, options: { commitment: string }) => ({
      send: async () => {
        hoisted.asked.push({ method: "getAccountInfo", address: asked, commitment: options.commitment });
        return { value: hoisted.account };
      },
    }),
    getMultipleAccounts: (asked: string[], options: { commitment: string }) => ({
      send: async () => {
        hoisted.asked.push({ method: "getMultipleAccounts", address: asked, commitment: options.commitment });
        return { value: hoisted.tables };
      },
    }),
    getLatestBlockhash: () => ({
      send: async () => ({
        value: { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw", lastValidBlockHeight: 9n },
      }),
    }),
    simulateTransaction: (
      _wire: string,
      options: { sigVerify: boolean; replaceRecentBlockhash: boolean },
    ) => ({
      send: async () => {
        hoisted.asked.push({
          method: `simulate sigVerify=${options.sigVerify} replace=${options.replaceRecentBlockhash}`,
        });
        return { value: hoisted.simulation };
      },
    }),
  },
}));

const {
  browserExitChain,
  CANNOT_BE_MOVED,
  COULD_NOT_CHECK,
  DETAILS_UNREADABLE,
  exitToSign,
  LOAN_CHANGED,
  MEMO_TOO_LONG,
  POLICY_UNREADABLE,
  UNSUPPORTED_LOAN,
} = await import("../src/lib/exitChain");
const { SETTLE_LOOKUP_TABLE, TABLE_UNREADABLE } = await import("../src/lib/lookupTable");
const { TransactionTooLarge } = await import("../src/lib/txs");

const ALT_PROGRAM = "AddressLookupTab1e1111111111111111111111111";
const ENTRY = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");

function table(options: { deactivated?: boolean; owner?: string } = {}) {
  const data = new Uint8Array(56 + 32);
  new DataView(data.buffer).setBigUint64(4, options.deactivated ? 5n : 2n ** 64n - 1n, true);
  data.set(getAddressEncoder().encode(ENTRY), 56);
  return {
    owner: options.owner ?? ALT_PROGRAM,
    data: [Buffer.from(data).toString("base64"), "base64"] as [string, string],
  };
}

beforeEach(() => {
  hoisted.account = null;
  hoisted.tables = [table()];
  hoisted.simulation = { err: null, logs: [] };
  hoisted.asked = [];
  hoisted.capabilitiesTable = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";
  vi.stubGlobal("fetch", async () =>
    Response.json({ pnft: true, legacy: true, pnftTable: hoisted.capabilitiesTable }),
  );
});

describe("the browser's chain for an Exit", () => {
  it("reads an account at confirmed, with its owner, and answers none for a missing one", async () => {
    expect(await browserExitChain.getAccount(ENTRY)).toBeNull();
    hoisted.account = { owner: ALT_PROGRAM, data: [Buffer.from([1, 2, 3]).toString("base64"), "base64"] };
    expect(await browserExitChain.getAccount(ENTRY)).toEqual({
      owner: ALT_PROGRAM,
      data: new Uint8Array([1, 2, 3]),
    });
    expect(hoisted.asked.every((a) => a.commitment === "confirmed")).toBe(true);
  });

  it("gives the Settle table to a Core Card, read at finalized and only while it is an active table", async () => {
    expect(await browserExitChain.lookupTableFor("core")).toEqual({ [SETTLE_LOOKUP_TABLE]: [ENTRY] });
    expect(hoisted.asked).toEqual([
      { method: "getMultipleAccounts", address: [SETTLE_LOOKUP_TABLE], commitment: "finalized" },
    ]);
    for (const broken of [table({ deactivated: true }), table({ owner: ENTRY }), null]) {
      hoisted.tables = [broken];
      await expect(browserExitChain.lookupTableFor("core")).rejects.toThrow(TABLE_UNREADABLE);
    }
  });

  it("gives the table the server names to a pNFT and to a Legacy NFT", async () => {
    hoisted.account = table();
    for (const standard of ["pnft", "legacy"] as const) {
      expect(await browserExitChain.lookupTableFor(standard)).toEqual({
        HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8: [ENTRY],
      });
    }
  });

  it("names the innermost program that failed a simulation of the unsigned transaction", async () => {
    const transaction = {
      messageBytes: new Uint8Array([1, 0, 0, 0]),
      signatures: { [ENTRY]: null },
    } as never;
    expect(await browserExitChain.simulateTransaction(transaction)).toEqual({ ok: true });
    hoisted.simulation = {
      err: { InstructionError: [1, "x"] },
      logs: ["Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s failed: custom program error: 0x1"],
    };
    expect(await browserExitChain.simulateTransaction(transaction)).toEqual({
      ok: false,
      error: '{"InstructionError":[1,"x"]}',
      failedProgram: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
    });
    expect(hoisted.asked.map((a) => a.method)).toEqual([
      "simulate sigVerify=false replace=true",
      "simulate sigVerify=false replace=true",
    ]);
  });
});

describe("what a Player reads when an Exit was not built", () => {
  const refusal = (more: object): ExitResult =>
    ({ ok: false, detail: "for the log", ...more }) as ExitRefusal;
  const words = (more: object) => {
    try {
      exitToSign(refusal(more));
    } catch (error) {
      return error;
    }
    throw new Error("it did not throw");
  };

  it("is a plain sentence for each reason, never the builder's own detail", () => {
    const sentences: [string, string][] = [
      ["loan-changed", LOAN_CHANGED],
      ["card-unreadable", DETAILS_UNREADABLE],
      ["unsupported-standard", UNSUPPORTED_LOAN],
      ["policy-unreadable", POLICY_UNREADABLE],
      ["memo-too-long", MEMO_TOO_LONG],
      ["cannot-be-moved", CANNOT_BE_MOVED],
    ];
    for (const [reason, sentence] of sentences)
      expect((words({ reason, failures: [] }) as Error).message).toBe(sentence);
  });

  it("is 'could not check' when the simulation of a guessed rule set could not be asked, and the network's own error for any other read", () => {
    const down = new Error("fetch failed");
    expect((words({ reason: "could-not-check", cause: down, reading: "simulation" }) as Error).message).toBe(
      COULD_NOT_CHECK,
    );
    for (const reading of ["loan", "config", "card", "blockhash", "policy"])
      expect(words({ reason: "could-not-check", cause: down, reading })).toBe(down);
  });

  it("is 'too large' when it does not fit, and why our table could not be loaded when that is the cause", () => {
    expect(words({ reason: "does-not-fit", size: 1_300, lookupTable: { state: "used" } })).toBeInstanceOf(
      TransactionTooLarge,
    );
    expect(
      words({ reason: "does-not-fit", size: 1_300, lookupTable: { state: "unloadable" } }),
    ).toBeInstanceOf(TransactionTooLarge);
    const unreadable = new Error(TABLE_UNREADABLE);
    expect(
      words({ reason: "does-not-fit", size: 1_300, lookupTable: { state: "unloadable", error: unreadable } }),
    ).toBe(unreadable);
  });
});
