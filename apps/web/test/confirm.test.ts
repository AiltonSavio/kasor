import type { SeenStatus } from "@kasor/sdk";
import { describe, expect, it } from "vitest";
import {
  ConfirmationUnknown,
  type ConfirmDeps,
  TransactionExpired,
  waitForConfirmation,
} from "../src/lib/chain";

function deps(statuses: (SeenStatus | undefined)[], heights: bigint[]): ConfirmDeps & { sleeps: number } {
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
      waitForConfirmation(deps([undefined, { seen: "landed" }], [100n]), 150n),
    ).resolves.toBeUndefined();
  });
  it("throws the chain's failure once it is confirmed", async () => {
    await expect(
      waitForConfirmation(
        deps([{ seen: "refused", err: { InstructionError: [0, "Custom"] } }], [100n]),
        150n,
      ),
    ).rejects.toThrow(/failed on the Solana network/);
  });
  it("waits through a failure the chain has not confirmed: on a fork that is dropped, the transaction can still land", async () => {
    await expect(
      waitForConfirmation(deps([{ seen: "unconfirmed" }, { seen: "landed" }], [100n]), 150n),
    ).resolves.toBeUndefined();
  });
  it("reports a transaction that never landed as expired once the chain is past its last valid block height", async () => {
    await expect(waitForConfirmation(deps([undefined], [100n, 151n]), 150n)).rejects.toBeInstanceOf(
      TransactionExpired,
    );
  });
  // Ticket 46, third review: the last read after expiry decides as the loop does, error first, and a signature the chain has seen
  // but not confirmed is not proof of anything.
  it("after expiry, a final read with an error is the chain's failure, never a success", async () => {
    await expect(
      waitForConfirmation(
        deps([undefined, { seen: "refused", err: { InstructionError: [0, "Custom"] } }], [151n]),
        150n,
      ),
    ).rejects.toThrow(/failed on the Solana network/);
  });
  it("after expiry, a final read that is processed but not confirmed is unknown, not expired", async () => {
    const error = await waitForConfirmation(deps([undefined, { seen: "unconfirmed" }], [151n]), 150n).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(ConfirmationUnknown);
  });
  it("does not call it expired when it landed just before the check", async () => {
    await expect(
      waitForConfirmation(deps([undefined, { seen: "landed" }], [151n]), 150n),
    ).resolves.toBeUndefined();
  });
  it("without a last valid block height it keeps waiting, then says to check the wallet", async () => {
    await expect(waitForConfirmation(deps([undefined], [999n]), undefined)).rejects.toThrow(
      /did not confirm in time/,
    );
  });

  it("keeps waiting through a rate-limited read, since the transaction may already have landed", async () => {
    let calls = 0;
    const d = deps([{ seen: "landed" }], [100n]);
    const flaky: ConfirmDeps = {
      ...d,
      status: async () => {
        if (calls++ < 3) throw new Error("HTTP error (429): Too Many Requests");
        return { seen: "landed" };
      },
    };
    await expect(waitForConfirmation(flaky, 150n)).resolves.toBeUndefined();
    expect(calls).toBe(4);
  });
  it("gives up when the reads keep failing, and says the transaction may have landed", async () => {
    const down: ConfirmDeps = {
      status: async () => {
        throw new Error("HTTP error (429): Too Many Requests");
      },
      blockHeight: async () => 100n,
      sleep: async () => {},
    };
    await expect(waitForConfirmation(down, 150n)).rejects.toThrow(/may have gone through/);
  });
});
