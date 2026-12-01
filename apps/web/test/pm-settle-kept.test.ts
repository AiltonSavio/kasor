// @vitest-environment happy-dom
// Ticket 46, second review: two tabs can settle the same bet. A tab whose read is slow must not write over what another tab kept
// meanwhile: the record is rewritten or removed only while it is still pending under the signature this tab settled.
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ onStatus: (() => undefined) as () => void }));
vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: {
    getSignatureStatuses: () => ({
      send: async () => {
        hoisted.onStatus();
        return { value: [{ err: null, confirmationStatus: "confirmed" }] };
      },
    }),
    getBlockHeight: () => ({ send: async () => 50n }),
  },
}));

import { settleKept } from "../src/lib/pm/pending";
import { type Position, remember, remembered } from "../src/lib/pm/position";

const ref = { card: "card", loanNumber: 231n };
const base: Position = { market: "M", side: "yes", title: "t", owner: "O" };
const borrowPending: Position = {
  ...base,
  pending: { signature: "DRAW", lastValidBlockHeight: "100", via: "borrow" },
};

beforeEach(() => {
  localStorage.clear();
  hoisted.onStatus = () => undefined;
});

describe("settling a kept bet", () => {
  it("writes what it found while the record is still the one it read", async () => {
    remember(ref, borrowPending);
    expect(await settleKept(ref, borrowPending)).toEqual({ ...base, unplaced: true });
    expect(remembered(ref)).toEqual({ ...base, unplaced: true });
  });

  it("leaves a newer record alone: another tab confirmed the swap while this one read the Draw's status", async () => {
    remember(ref, borrowPending);
    hoisted.onStatus = () => remember(ref, { ...base, signature: "SWAP" });
    expect(await settleKept(ref, borrowPending)).toEqual({ ...base, signature: "SWAP" });
    expect(remembered(ref)).toEqual({ ...base, signature: "SWAP" });
  });
});
