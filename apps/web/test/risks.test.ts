import { describe, expect, it } from "vitest";
import { RISKS } from "../src/lib/risks";

describe("the Risks sheet keeps the statements the home page had", () => {
  it("states the risks the spec lists, less the one Ailton removed", () => {
    expect(RISKS).toHaveLength(5);
    const text = RISKS.join(" ");
    for (const phrase of [
      "buyback is a promise",
      "move, burn or freeze any Card",
      "transfer rule",
      "United States",
      "buyback window ends",
    ]) {
      expect(text).toContain(phrase);
    }
  });

  it("carries the transfer-rule sentence the owner approved, word for word", () => {
    expect(RISKS).toContain(
      "Some Cards can only be moved under a transfer rule that Collector Crypt, or the company that publishes the rule, can change at any time. If a change stopped our program from moving your Card, you could not take it back, repay to get it back or give it up until the change was undone, and the dates of your Loan would not wait: once it is undone, a Card whose grace period has ended can become ours at once.",
    );
  });
});
