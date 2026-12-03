import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: {
    getSignatureStatuses: (_sigs: unknown, options?: { searchTransactionHistory?: boolean }) => ({
      send: async () => {
        return {
          value: [options?.searchTransactionHistory ? { err: null, confirmationStatus: "finalized" } : null],
        };
      },
    }),
    getBlockHeight: () => ({ send: async () => 999n }),
  },
}));

import { openBorrowedSeat } from "../src/lib/borrowRun";

const SPLIT = "EPUwTH2ZB1Tnr4uCnNtbMHztFyXbqBetvPzXian4pYmE";

describe("settling a lost open", () => {
  it("finds a confirmation that is only in the transaction history, and opens nothing", async () => {
    const prepare = vi.fn();
    const out = await openBorrowedSeat({
      wallet: {
        name: "Demo",
        address: "11111111111111111111111111111111",
        signTransaction: vi.fn(),
      } as never,
      open: {
        machine: "pokemon_25",
        question: "gen1",
        answer: 0,
        maxPrice: 10_470_000n,
        attempt: { split: SPLIT, signature: "Sig1", lastValidBlockHeight: 200n },
      },
      onProgress: () => {},
      deps: { prepare },
    });
    expect(out).toEqual({ ok: true, seat: SPLIT });
    expect(prepare).not.toHaveBeenCalled();
  });
});
