// Ticket 46 review: a bet whose transaction's answer was lost is kept pending under its signature. When the Card is opened the
// chain says what became of it, so a bet that never landed is not shown on a later Loan with the same number.
import { describe, expect, it } from "vitest";
import { reconcileBet } from "../src/lib/pm/pending";
import type { Position } from "../src/lib/pm/position";

const base: Position = { market: "M", side: "yes", title: "t", owner: "O" };
const pendingVia = (via: "bundle" | "borrow" | "swap"): Position => ({
  ...base,
  pending: { signature: "SIG", lastValidBlockHeight: "100", via },
});
type Status = { err: unknown; confirmed: boolean } | undefined;
const chain = (status: Status, height = 50n, afterExpiry: Status = status) => {
  let reads = 0;
  return {
    status: async () => (reads++ === 0 ? status : afterExpiry),
    blockHeight: async () => height,
  };
};

describe("a bet kept pending under its signature", () => {
  it("is placed once its bundle confirmed: the signature is the swap's", async () => {
    expect(await reconcileBet(pendingVia("bundle"), chain({ err: null, confirmed: true }))).toEqual({
      ...base,
      signature: "SIG",
    });
  });

  it("is still to buy once its plain Draw confirmed", async () => {
    expect(await reconcileBet(pendingVia("borrow"), chain({ err: null, confirmed: true }))).toEqual({
      ...base,
      unplaced: true,
    });
  });

  it("is forgotten when the chain refused it, or when it was never seen and its blockhash has expired", async () => {
    expect(
      await reconcileBet(pendingVia("bundle"), chain({ err: { Custom: 6007 }, confirmed: true })),
    ).toBeNull();
    expect(await reconcileBet(pendingVia("bundle"), chain(undefined, 101n))).toBeNull();
    expect(await reconcileBet(pendingVia("borrow"), chain(undefined, 101n))).toBeNull();
  });

  it("stays pending while it could still land or is not yet confirmed", async () => {
    expect(await reconcileBet(pendingVia("bundle"), chain(undefined, 100n))).toEqual(pendingVia("bundle"));
    expect(await reconcileBet(pendingVia("bundle"), chain({ err: null, confirmed: false }))).toEqual(
      pendingVia("bundle"),
    );
  });

  it("leaves a bet with nothing pending as it is", async () => {
    const placed = { ...base, signature: "S2" };
    expect(await reconcileBet(placed, chain(undefined, 999n))).toBe(placed);
  });

  it("a swap bought on its own: placed once confirmed; still to buy, not forgotten, when refused or expired, since the Loan is drawn", async () => {
    expect(await reconcileBet(pendingVia("swap"), chain({ err: null, confirmed: true }))).toEqual({
      ...base,
      signature: "SIG",
    });
    expect(await reconcileBet(pendingVia("swap"), chain({ err: { Custom: 1 }, confirmed: true }))).toEqual({
      ...base,
      unplaced: true,
    });
    expect(await reconcileBet(pendingVia("swap"), chain(undefined, 101n))).toEqual({
      ...base,
      unplaced: true,
    });
  });

  it("reads the status once more after seeing the blockhash expire: a transaction that landed meanwhile is kept", async () => {
    expect(
      await reconcileBet(pendingVia("bundle"), chain(undefined, 101n, { err: null, confirmed: true })),
    ).toEqual({ ...base, signature: "SIG" });
  });
});
