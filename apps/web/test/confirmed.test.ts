import type { SeenStatus } from "@kasor/sdk";
import { describe, expect, it } from "vitest";
import { type ConfirmDeps, TransactionExpired, waitForConfirmation } from "../src/lib/chain";
import { announceConfirmed, onConfirmed } from "../src/lib/confirmed";

const deps = (statuses: (SeenStatus | undefined)[], heights: bigint[]): ConfirmDeps => {
  let s = 0;
  let h = 0;
  return {
    status: async () => statuses[Math.min(s++, statuses.length - 1)],
    blockHeight: async () => heights[Math.min(h++, heights.length - 1)] as bigint,
    sleep: async () => undefined,
  };
};

describe("every confirmed transaction refreshes the balances", () => {
  it("announces once a transaction confirms, to every listener", async () => {
    let a = 0;
    let b = 0;
    const stopA = onConfirmed(() => a++);
    const stopB = onConfirmed(() => b++);
    await waitForConfirmation(deps([undefined, { status: "landed" }], [100n]), {
      signature: "SIG",
      lastValidBlockHeight: 150n,
    });
    expect([a, b]).toEqual([1, 1]);
    stopA();
    await waitForConfirmation(deps([{ status: "landed" }], [100n]), { signature: "SIG" });
    expect([a, b]).toEqual([1, 2]);
    stopB();
  });

  it("announces nothing when the transaction fails or expires", async () => {
    let n = 0;
    const stop = onConfirmed(() => n++);
    await expect(
      waitForConfirmation(deps([{ status: "refused", err: "boom" }], [100n]), {
        signature: "SIG",
        lastValidBlockHeight: 150n,
      }),
    ).rejects.toThrow();
    await expect(
      waitForConfirmation(deps([undefined], [100n, 151n]), { signature: "SIG", lastValidBlockHeight: 150n }),
    ).rejects.toBeInstanceOf(TransactionExpired);
    expect(n).toBe(0);
    stop();
  });

  it("one listener that throws does not stop the others", () => {
    let reached = false;
    const stopBad = onConfirmed(() => {
      throw new Error("cannot refresh");
    });
    const stopGood = onConfirmed(() => {
      reached = true;
    });
    expect(() => announceConfirmed()).not.toThrow();
    expect(reached).toBe(true);
    stopBad();
    stopGood();
  });
});
