import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: { getAccountInfo: () => ({ send }) },
}));

import { currentRentDestination } from "../src/lib/exits";
import { parseLookupTable, TABLE_UNREADABLE } from "../src/lib/lookupTable";
import { POLICY_UNREADABLE } from "../src/lib/standardTx";

beforeEach(() => send.mockReset());

describe("what a Player reads when something the app needs from the network is unreadable", () => {
  it("is a plain sentence when the policy account is missing", async () => {
    send.mockResolvedValue({ value: null });
    await expect(currentRentDestination()).rejects.toThrow(POLICY_UNREADABLE);
  });

  it("is a plain sentence when the policy account is not one the app can read, not the reader's own message", async () => {
    send.mockResolvedValue({ value: { data: [Buffer.from("short").toString("base64"), "base64"] } });
    await expect(currentRentDestination()).rejects.toThrow(POLICY_UNREADABLE);
  });

  it("is a plain sentence when a lookup table is not one", () => {
    expect(() => parseLookupTable(new Uint8Array(3))).toThrow(TABLE_UNREADABLE);
  });
});
