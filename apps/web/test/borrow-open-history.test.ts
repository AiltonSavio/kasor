import { rpcAttemptChain } from "@kasor/sdk";
import { describe, expect, it, vi } from "vitest";
import { openBorrowedSeat } from "../src/lib/followUps/newSplit";

/** An RPC that shows the open only to a status read that searches the transaction history. */
const rpc = {
  getSignatureStatuses: (_sigs: unknown, options?: { searchTransactionHistory?: boolean }) => ({
    send: async () => ({
      value: [options?.searchTransactionHistory ? { err: null, confirmationStatus: "finalized" } : null],
    }),
  }),
  getBlockHeight: () => ({ send: async () => 999n }),
};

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
      deps: { prepare, chain: rpcAttemptChain(rpc as never, "history") },
    });
    expect(out).toEqual({ ok: true, placed: { split: SPLIT } });
    expect(prepare).not.toHaveBeenCalled();
  });
});
