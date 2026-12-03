import { describe, expect, it } from "vitest";
import {
  type Attempt,
  type AttemptChain,
  resolveAttempt,
  rpcAttemptChain,
  type SeenStatus,
  seenStatus,
  waitForAttempt,
} from "../src/attempt";

const unconfirmed: SeenStatus = { status: "unconfirmed" };
const landed: SeenStatus = { status: "landed" };
const refused: SeenStatus = { status: "refused", err: { Custom: 6007 } };

/** A chain that answers each status read from `statuses` in turn (the last one repeats) at one block height. */
function chain(statuses: (SeenStatus | undefined)[], height = 50n) {
  const asked = { status: 0, height: 0 };
  const port: AttemptChain = {
    status: async () => statuses[Math.min(asked.status++, statuses.length - 1)],
    blockHeight: async () => {
      asked.height++;
      return height;
    },
  };
  return { port, asked };
}
const attempt: Attempt = { signature: "SIG", lastValidBlockHeight: 100n };

describe("what the chain's answer about a signature means", () => {
  it("is nothing when the chain has not seen it", () => {
    expect(seenStatus(null)).toBeUndefined();
    expect(seenStatus(undefined)).toBeUndefined();
  });

  it("is final only once confirmed or finalized: a success, or a refusal with its error", () => {
    expect(seenStatus({ err: null, confirmationStatus: "confirmed" })).toEqual(landed);
    expect(seenStatus({ err: null, confirmationStatus: "finalized" })).toEqual(landed);
    expect(seenStatus({ err: { Custom: 6007 }, confirmationStatus: "finalized" })).toEqual(refused);
  });

  it("is unconfirmed before that, with an error or without: a fork that is dropped takes its answer with it", () => {
    expect(seenStatus({ err: null, confirmationStatus: "processed" })).toEqual(unconfirmed);
    expect(seenStatus({ err: { Custom: 6007 }, confirmationStatus: "processed" })).toEqual(unconfirmed);
    expect(seenStatus({ err: { Custom: 6007 }, confirmationStatus: null })).toEqual(unconfirmed);
  });
});

describe("what became of a send whose answer was lost", () => {
  it("landed once the chain confirms it", async () => {
    expect(await resolveAttempt(attempt, chain([landed]).port)).toEqual({ outcome: "landed" });
  });

  it("did not land once the chain confirms its refusal, and says why", async () => {
    expect(await resolveAttempt(attempt, chain([refused]).port)).toEqual({
      outcome: "not-landed",
      why: "refused",
      err: { Custom: 6007 },
    });
  });

  it("is unknown while the chain has seen it without confirming it, whatever the block height", async () => {
    const early = chain([unconfirmed], 50n);
    expect(await resolveAttempt(attempt, early.port)).toEqual({ outcome: "unknown", seen: true });
    expect(await resolveAttempt(attempt, chain([unconfirmed], 101n).port)).toEqual({
      outcome: "unknown",
      seen: true,
    });
  });

  it("is unknown while it is unseen and its blockhash is still valid", async () => {
    expect(await resolveAttempt(attempt, chain([undefined], 100n).port)).toEqual({
      outcome: "unknown",
      seen: false,
    });
  });

  it("did not land when it is unseen, its blockhash has expired and one more read still does not show it", async () => {
    const c = chain([undefined], 101n);
    expect(await resolveAttempt(attempt, c.port)).toEqual({ outcome: "not-landed", why: "expired" });
    expect(c.asked.status).toBe(2);
  });

  it("reads once more after seeing the expiry, since it may have landed between the two reads", async () => {
    expect(await resolveAttempt(attempt, chain([undefined, landed], 101n).port)).toEqual({
      outcome: "landed",
    });
    expect(await resolveAttempt(attempt, chain([undefined, refused], 101n).port)).toEqual({
      outcome: "not-landed",
      why: "refused",
      err: { Custom: 6007 },
    });
    expect(await resolveAttempt(attempt, chain([undefined, unconfirmed], 101n).port)).toEqual({
      outcome: "unknown",
      seen: true,
    });
  });

  it("never calls an unseen send expired without its last valid block height", async () => {
    expect(await resolveAttempt({ signature: "SIG" }, chain([undefined], 999n).port)).toEqual({
      outcome: "unknown",
      seen: false,
    });
  });
});

describe("waiting for a send to be decided", () => {
  const wait = (most: number) => {
    const slept: number[] = [];
    return { slept, more: (looks: number) => looks < most, sleep: async (ms: number) => void slept.push(ms) };
  };

  it("looks again once a second until the chain decides", async () => {
    const w = wait(10);
    expect(await waitForAttempt(attempt, chain([undefined, unconfirmed, landed]).port, w)).toEqual({
      outcome: "landed",
    });
    expect(w.slept).toEqual([1000, 1000]);
  });

  it("gives back unknown when told to stop looking, without a sleep after the last look", async () => {
    const w = wait(3);
    expect(await waitForAttempt(attempt, chain([unconfirmed]).port, w)).toEqual({
      outcome: "unknown",
      seen: true,
    });
    expect(w.slept).toEqual([1000, 1000]);
  });

  it("stops at once on an expired send", async () => {
    const w = wait(10);
    expect(await waitForAttempt(attempt, chain([undefined], 101n).port, w)).toEqual({
      outcome: "not-landed",
      why: "expired",
    });
    expect(w.slept).toEqual([]);
  });

  /** A chain whose first `failures` status reads throw, then show the send landed. */
  const flaky = (failures: number): AttemptChain => {
    let reads = 0;
    return {
      status: async () => {
        if (reads++ < failures) throw new Error("HTTP error (429): Too Many Requests");
        return landed;
      },
      blockHeight: async () => 50n,
    };
  };

  it("throws the read's error at the first look the chain cannot answer, unless told to look again", async () => {
    await expect(waitForAttempt(attempt, flaky(1), wait(10))).rejects.toThrow(/429/);
  });

  it("asks again after a look the chain could not answer, since the send may already have landed", async () => {
    const w = { ...wait(10), failedLooks: { most: 3, everyMs: 2000 } };
    expect(await waitForAttempt(attempt, flaky(2), w)).toEqual({ outcome: "landed" });
    expect(w.slept).toEqual([2000, 2000]);
  });

  it("throws the read's error once that many looks in a row could not be answered", async () => {
    const w = { ...wait(10), failedLooks: { most: 3, everyMs: 2000 } };
    await expect(waitForAttempt(attempt, flaky(3), w)).rejects.toThrow(/429/);
    expect(w.slept).toEqual([2000, 2000]);
  });
});

describe("the chain's two reads on an RPC", () => {
  const rpc = () => {
    const asked: unknown[] = [];
    const fake = {
      getSignatureStatuses: (signatures: string[], options: unknown) => ({
        send: async () => {
          asked.push([signatures, options]);
          return { value: [{ err: null, confirmationStatus: "finalized" }] };
        },
      }),
      getBlockHeight: () => ({ send: async () => 7n }),
    };
    return { asked, fake: fake as never };
  };

  it("searches the ledger for an attempt sent earlier, and only the recent statuses for one just sent", async () => {
    const earlier = rpc();
    expect(await rpcAttemptChain(earlier.fake, "history").status("SIG")).toEqual(landed);
    expect(earlier.asked).toEqual([[["SIG"], { searchTransactionHistory: true }]]);
    const just = rpc();
    await rpcAttemptChain(just.fake, "recent").status("SIG");
    expect(just.asked).toEqual([[["SIG"], { searchTransactionHistory: false }]]);
    expect(await rpcAttemptChain(just.fake, "recent").blockHeight()).toBe(7n);
  });
});
