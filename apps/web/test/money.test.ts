import { describe, expect, it } from "vitest";
import { formatUsdc, maxDraw, parseUsdc } from "../src/lib/money";

describe("formatUsdc", () => {
  it("drops the cents of a whole-dollar amount", () => {
    expect(formatUsdc(51_000_000n)).toBe("$51");
  });
  it("shows two decimals otherwise", () => {
    expect(formatUsdc(29_750_000n)).toBe("$29.75");
    expect(formatUsdc(300_000n)).toBe("$0.30");
    expect(formatUsdc(5_000_000n + 700_000n)).toBe("$5.70");
  });
  it("rounds down, never up", () => {
    expect(formatUsdc(22_312_500n)).toBe("$22.31");
    expect(formatUsdc(9_999_999n)).toBe("$9.99");
    expect(formatUsdc(1n)).toBe("$0");
  });
  it("groups thousands", () => {
    expect(formatUsdc(1_234_500_000n)).toBe("$1,234.50");
  });
});

describe("parseUsdc", () => {
  it("reads whole and fractional dollars", () => {
    expect(parseUsdc("50")).toBe(50_000_000n);
    expect(parseUsdc("29.75")).toBe(29_750_000n);
    expect(parseUsdc("0.000001")).toBe(1n);
  });
  it("refuses junk and extra precision", () => {
    expect(() => parseUsdc("1.0000001")).toThrow();
    expect(() => parseUsdc("-1")).toThrow();
    expect(() => parseUsdc("")).toThrow();
  });
});

describe("maxDraw", () => {
  it("is 75% of the Buyback Price from the walk-through: $51 gives $38.25", () => {
    expect(formatUsdc(maxDraw(51_000_000n, 7500))).toBe("$38.25");
  });
  it("rounds down like the program (29.75 at 75% is 22.3125)", () => {
    expect(maxDraw(29_750_000n, 7500)).toBe(22_312_500n);
    expect(maxDraw(1n, 7500)).toBe(0n);
  });
  it("is capped by the largest single Loan", () => {
    expect(maxDraw(400_000_000n, 7500, 200_000_000n)).toBe(200_000_000n);
    expect(maxDraw(100_000_000n, 7500, 200_000_000n)).toBe(75_000_000n);
  });
});
