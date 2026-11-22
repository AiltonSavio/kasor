import { describe, expect, it } from "vitest";
import { scallopPath } from "../src/lib/scallop";

describe("scallopPath", () => {
  const coords = (d: string) =>
    d
      .slice(1, -1)
      .split("L")
      .map((p) => p.split(" ").map(Number) as [number, number]);

  it("is a closed path that stays inside its box", () => {
    const d = scallopPath(400, 520);
    expect(d.startsWith("M")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
    for (const [x, y] of coords(d)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(400);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(520);
    }
  });

  it("has a wavy edge: x reverses direction more often than a plain ellipse, which reverses twice", () => {
    const xs = coords(scallopPath(400, 520)).map(([x]) => x);
    let reversals = 0;
    for (let i = 2; i < xs.length; i++) {
      if (Math.sign(xs[i] - xs[i - 1]) * Math.sign(xs[i - 1] - xs[i - 2]) < 0) reversals++;
    }
    expect(reversals).toBeGreaterThan(8);
  });
});
