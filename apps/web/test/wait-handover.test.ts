// Phone test 2026-11-26, defect 7: after "Trade open" the Long/Short ticket showed again for a moment before the live Card. The wait
// closed at once while the Card's screen was still reading the new Loan, so the ticket under it showed through.
import { describe, expect, it } from "vitest";
import { handOverToCard } from "../src/lib/wait";

describe("the wait hands over to the live Card", () => {
  it("closes the ticket under it first, and itself only once the Card's screen has read the Loan", async () => {
    const order: string[] = [];
    let finish: () => void = () => undefined;
    const reading = new Promise<void>((r) => {
      finish = r;
    });
    const done = handOverToCard({
      closeTicket: () => order.push("ticket closed"),
      navigate: () => order.push("navigate"),
      reload: async () => {
        order.push("reading");
        await reading;
        order.push("read");
      },
      closeWait: () => order.push("wait closed"),
    });
    await Promise.resolve();
    expect(order).not.toContain("wait closed");
    finish();
    await done;
    expect(order).toEqual(["ticket closed", "navigate", "reading", "read", "wait closed"]);
  });

  it("still closes the wait when the read fails, so it can never stay up", async () => {
    let closed = false;
    await handOverToCard({
      closeTicket: () => undefined,
      navigate: () => undefined,
      reload: async () => {
        throw new Error("offline");
      },
      closeWait: () => {
        closed = true;
      },
    });
    expect(closed).toBe(true);
  });
});
