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
});
