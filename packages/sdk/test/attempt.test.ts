import { describe, expect, it } from "vitest";
import {
  type Attempt,
  type AttemptChain,
  resolveAttempt,
  type SeenStatus,
  seenStatus,
  waitForAttempt,
} from "../src/attempt";

const unconfirmed: SeenStatus = { seen: "unconfirmed" };
const landed: SeenStatus = { seen: "landed" };
const refused: SeenStatus = { seen: "refused", err: { Custom: 6007 } };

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

  it("never calls an unseen send expired without its last valid block height, and does not ask for the height", async () => {
    const c = chain([undefined], 999n);
    expect(await resolveAttempt({ signature: "SIG" }, c.port)).toEqual({ outcome: "unknown", seen: false });
    expect(c.asked.height).toBe(0);
  });
});

describe("waiting for a send to be decided", () => {
  const wait = (looks: number) => {
    const slept: number[] = [];
    return { slept, looks, everyMs: 1000, sleep: async (ms: number) => void slept.push(ms) };
  };

  it("looks again until the chain decides, sleeping between looks", async () => {
    const w = wait(10);
    expect(await waitForAttempt(attempt, chain([undefined, unconfirmed, landed]).port, w)).toEqual({
      outcome: "landed",
    });
    expect(w.slept).toEqual([1000, 1000]);
  });

  it("waits through a refusal the chain has not confirmed, and lands when the surviving fork takes it", async () => {
    // seenStatus turns an unconfirmed error into `unconfirmed`: the wait cannot end on it
    const fork = seenStatus({ err: { Custom: 1 }, confirmationStatus: "processed" });
    expect(await waitForAttempt(attempt, chain([fork, landed]).port, wait(5))).toEqual({ outcome: "landed" });
  });

  it("gives back unknown when its looks run out, without a sleep after the last", async () => {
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
});
