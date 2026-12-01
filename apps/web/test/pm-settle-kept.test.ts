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
import { loadLoanReceipt } from "../src/lib/receipts";

const ref = { card: "card", loanNumber: 231n };
const base: Position = { market: "M", side: "yes", title: "t", owner: "O" };
// the $10 YES bundle of the first devnet run
const SIG = "5pE4eF9rhgbi17Kzm2epEG7B89F1vFovQ5nBXU8ddhSf1NpHyP6CouHx4Q8PxmQFMfAWCSrijzN9uJW8paiBtMnN";
const borrowPending: Position = { ...base, pending: { signature: SIG, lastValidBlockHeight: "100" } };

beforeEach(() => {
  localStorage.clear();
  hoisted.onStatus = () => undefined;
});

describe("settling a kept bet", () => {
  it("writes what it found while the record is still the one it read, with the Loan's borrow receipt a lost answer never saved", async () => {
    remember(ref, borrowPending);
    expect(await settleKept(ref, borrowPending)).toEqual({ ...base, signature: SIG });
    expect(remembered(ref)).toEqual({ ...base, signature: SIG });
    expect(loadLoanReceipt(ref, "borrow")?.signature).toBe(SIG);
  });

  it("leaves a newer record alone: another tab settled it while this one read the status", async () => {
    remember(ref, borrowPending);
    const newer = { ...base, pending: { signature: "OTHER", lastValidBlockHeight: "200" } };
    hoisted.onStatus = () => remember(ref, newer);
    expect(await settleKept(ref, borrowPending)).toEqual(newer);
    expect(remembered(ref)).toEqual(newer);
  });
});
