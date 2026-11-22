import { describe, expect, it } from "vitest";
import { RISKS } from "../src/lib/risks";

describe("the Risks sheet keeps every statement the home page had", () => {
  it("states the five risks from the spec", () => {
    expect(RISKS).toHaveLength(5);
    const text = RISKS.join(" ");
    for (const phrase of [
      "buyback is a promise",
      "move, burn or freeze any Card",
      "United States",
      "unaudited",
      "buyback window ends",
    ]) {
      expect(text).toContain(phrase);
    }
  });
});
