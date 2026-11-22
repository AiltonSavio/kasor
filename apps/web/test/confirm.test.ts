import { describe, expect, it } from "vitest";
import { type ConfirmDeps, TransactionExpired, waitForConfirmation } from "../src/lib/chain";

function deps(
  statuses: ({ err: unknown; confirmed: boolean } | undefined)[],
  heights: bigint[],
): ConfirmDeps & { sleeps: number } {
  let s = 0;
  let h = 0;
  const d = {
    sleeps: 0,
    status: async () => statuses[Math.min(s++, statuses.length - 1)],
    blockHeight: async () => heights[Math.min(h++, heights.length - 1)] as bigint,
    sleep: async () => {
      d.sleeps++;
    },
  };
  return d;
}

describe("waitForConfirmation", () => {
  it("returns once the transaction is confirmed", async () => {
    await expect(
      waitForConfirmation(deps([undefined, { err: null, confirmed: true }], [100n]), 150n),
    ).resolves.toBeUndefined();
  });
  it("throws the chain's failure", async () => {
    await expect(
      waitForConfirmation(
        deps([{ err: { InstructionError: [0, "Custom"] }, confirmed: false }], [100n]),
        150n,
      ),
    ).rejects.toThrow(/failed on chain/);
  });
  it("reports a transaction that never landed as expired once the chain is past its last valid block height", async () => {
    await expect(waitForConfirmation(deps([undefined], [100n, 151n]), 150n)).rejects.toBeInstanceOf(
      TransactionExpired,
    );
  });
  it("does not call it expired when it landed just before the check", async () => {
    await expect(
      waitForConfirmation(deps([undefined, { err: null, confirmed: true }], [151n]), 150n),
    ).resolves.toBeUndefined();
  });
  it("without a last valid block height it keeps waiting, then says to check the wallet", async () => {
    await expect(waitForConfirmation(deps([undefined], [999n]), undefined)).rejects.toThrow(
      /did not confirm in time/,
    );
  });
});
