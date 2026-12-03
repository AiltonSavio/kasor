import { rpcAttemptChain } from "@kasor/sdk";
import { describe, expect, it, vi } from "vitest";
import { newSplit } from "../src/lib/followUps/newSplit";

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
    const out = await newSplit({ prepare, chain: rpcAttemptChain(rpc as never, "history") } as never).after?.(
      {
        choice: {
          kind: "newSplit",
          principal: 10_470_000n,
          minDeadline: 0n,
          seat: { machine: "pokemon_25", question: "gen1", answer: 0 },
          label: "Pokemon",
        },
        ref: { card: "C", loanNumber: 1n },
        reveal: {} as never,
        network: "devnet",
        wallet: {
          name: "Demo",
          address: "11111111111111111111111111111111",
          signTransaction: vi.fn(),
        } as never,
        progress: () => {},
        confirm: async () => true,
        current: () => true,
        carry: {
          machine: "pokemon_25",
          question: "gen1",
          answer: 0,
          maxPrice: 10_470_000n,
          attempt: { split: SPLIT, signature: "Sig1", lastValidBlockHeight: 200n },
        },
      } as never,
    );
    expect(out).toEqual({ ok: true, placed: { split: SPLIT } });
    expect(prepare).not.toHaveBeenCalled();
  });
});
