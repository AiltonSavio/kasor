import { describe, expect, it } from "vitest";
import { handOverToCard } from "../src/lib/wait";

describe("the wait hands over to the live Card", () => {
  it("navigates first, then closes only once the Card's screen has read the Loan", async () => {
    const order: string[] = [];
    let finish: () => void = () => undefined;
    const reading = new Promise<void>((r) => {
      finish = r;
    });
    const done = handOverToCard({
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
    expect(order).toEqual(["navigate", "reading", "read", "wait closed"]);
  });

  it("still closes the wait when the read fails, so it can never stay up", async () => {
    let closed = false;
    await handOverToCard({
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
