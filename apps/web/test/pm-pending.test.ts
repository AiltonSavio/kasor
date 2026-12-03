import type { SeenStatus } from "@kasor/sdk";
// Ticket 46: a Draw with its bet whose answer was lost is kept pending under its signature. When the Card is opened the chain says
// what became of it, so a bet that never landed is not shown on a later Loan with the same number.
import { describe, expect, it } from "vitest";
import { reconcileBet } from "../src/lib/pm/pending";
import type { Position } from "../src/lib/pm/position";

const base: Position = { market: "M", side: "yes", title: "t", owner: "O" };
const pending: Position = { ...base, pending: { signature: "SIG", lastValidBlockHeight: "100" } };
type Status = SeenStatus | undefined;
const chain = (status: Status, height = 50n, afterExpiry: Status = status) => {
  let reads = 0;
  return {
    status: async () => (reads++ === 0 ? status : afterExpiry),
    blockHeight: async () => height,
  };
};

describe("a Draw with its bet kept pending under its signature", () => {
  it("is placed once it confirmed: the signature is the bet's", async () => {
    expect(await reconcileBet(pending, chain({ seen: "landed" }))).toEqual({
      ...base,
      signature: "SIG",
    });
  });

  it("is forgotten when the chain confirmed its refusal, or when it was never seen and its blockhash has expired", async () => {
    expect(await reconcileBet(pending, chain({ seen: "refused", err: { Custom: 6007 } }))).toBeNull();
    expect(await reconcileBet(pending, chain(undefined, 101n))).toBeNull();
  });

  it("stays pending while it could still land, or the chain has seen it without confirming it", async () => {
    expect(await reconcileBet(pending, chain(undefined, 100n))).toEqual(pending);
    expect(await reconcileBet(pending, chain({ seen: "unconfirmed" }))).toEqual(pending);
    expect(await reconcileBet(pending, chain(undefined, 101n, { seen: "unconfirmed" }))).toEqual(pending);
  });

  it("hands back the same bet while it is pending: `settleKept` and `useSettlePending` tell that by identity", async () => {
    expect(await reconcileBet(pending, chain({ seen: "unconfirmed" }))).toBe(pending);
    expect(await reconcileBet(pending, chain(undefined, 101n, { seen: "unconfirmed" }))).toBe(pending);
  });

  it("reads the status once more after seeing the blockhash expire: one that landed meanwhile is kept, one confirmed as refused is forgotten", async () => {
    expect(await reconcileBet(pending, chain(undefined, 101n, { seen: "landed" }))).toEqual({
      ...base,
      signature: "SIG",
    });
    expect(
      await reconcileBet(pending, chain(undefined, 101n, { seen: "refused", err: { Custom: 1 } })),
    ).toBeNull();
  });

  it("leaves a bet with nothing pending as it is", async () => {
    const placed = { ...base, signature: "S2" };
    expect(await reconcileBet(placed, chain(undefined, 999n))).toBe(placed);
  });
});
