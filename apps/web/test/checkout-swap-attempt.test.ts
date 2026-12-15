import { describe, expect, it } from "vitest";
import { type SwapAttemptChain, settleAttempt } from "@/server/checkout/swapAttempt";

type Seen = Awaited<ReturnType<SwapAttemptChain["status"]>>;
const chain = (answers: Seen[], height: bigint): SwapAttemptChain & { asked: number } => {
  const c = {
    asked: 0,
    status: async () => answers[Math.min(c.asked++, answers.length - 1)] ?? null,
    finalizedHeight: async () => height,
  };
  return c;
};
const FINAL_OK = { confirmationStatus: "finalized", err: null };
const FINAL_ERR = { confirmationStatus: "finalized", err: { InstructionError: [2, "Custom"] } };
const CONFIRMED_ERR = { confirmationStatus: "confirmed", err: { InstructionError: [2, "Custom"] } };

describe("settling a swap the server sent, from the finalized chain only", () => {
  it.each([
    ["finalized success", [FINAL_OK], 10n, "landed"],
    ["finalized failure", [FINAL_ERR], 10n, "refused"],
    // A confirmed failure can still be rolled back with its fork: the USDC may yet move, so nothing is offered again.
    ["confirmed failure", [CONFIRMED_ERR], 10n, "unknown"],
    ["confirmed success", [{ confirmationStatus: "confirmed", err: null }], 10n, "unknown"],
    ["unseen within its blockhash's life", [null], 100n, "unknown"],
    ["unseen past its life, and still unseen on a second read", [null, null], 101n, "expired"],
    ["unseen, then finalized on the second read", [null, FINAL_OK], 101n, "landed"],
  ] as const)("%s", async (_what, answers, height, outcome) => {
    expect(await settleAttempt("sig", 100n, chain([...answers], height))).toBe(outcome);
  });
});
