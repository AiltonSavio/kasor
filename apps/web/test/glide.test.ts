import { describe, expect, it } from "vitest";
import { glideText, glideValue } from "../src/lib/glide";

describe("the amount glide", () => {
  it("starts at the old value, ends at the new one and eases out", () => {
    expect(glideValue(10, 50, 0)).toBe(10);
    expect(glideValue(10, 50, 1)).toBe(50);
    expect(glideValue(10, 50, 0.5)).toBeGreaterThan(30);
    expect(glideValue(50, 10, 0.5)).toBeLessThan(30);
  });

  it("shows whole amounts whole and others to cents", () => {
    expect(glideText(25)).toBe("25");
    expect(glideText(12.5)).toBe("12.50");
  });
});
