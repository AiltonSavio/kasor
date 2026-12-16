import { describe, expect, it } from "vitest";
import { handOverToLoan } from "../src/lib/wait";

describe("after a Loan pays out the screen becomes the live Card from the confirmed result", () => {
  it("shows the Loan without re-reading the Card, then closes the wait", async () => {
    const order: string[] = [];
    await handOverToLoan({
      navigate: () => order.push("navigate"),
      showLoan: () => order.push("live Card"),
      closeWait: () => order.push("wait closed"),
    });
    expect(order).toEqual(["navigate", "live Card", "wait closed"]);
  });
});
