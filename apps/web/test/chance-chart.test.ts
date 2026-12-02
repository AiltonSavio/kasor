import { describe, expect, it } from "vitest";
import { chanceTicks, stepPath, windowed } from "../src/lib/pm/chanceChart";

const line = [
  { at: 0, yes: 0.5 },
  { at: 100, yes: 0.45 },
  { at: 200, yes: 0.6 },
  { at: 300, yes: 0.7 },
];

describe("the chance chart (ticket 100)", () => {
  it("keeps the whole line when the window holds it", () => {
    expect(windowed(line, 0)).toEqual(line);
  });
  it("starts a shorter window at the price that held when it opens", () => {
    expect(windowed(line, 150)).toEqual([
      { at: 150, yes: 0.45 },
      { at: 200, yes: 0.6 },
      { at: 300, yes: 0.7 },
    ]);
  });
  it("draws each price flat until the next fill, as a step", () => {
    const x = (at: number) => at / 10;
    const y = (yes: number) => 100 - yes * 100;
    expect(stepPath(line, x, y)).toBe("M0 50H10V55H20V40H30V30");
  });
  it("puts the ticks on whole steps around the prices, inside 0 to 100%", () => {
    expect(chanceTicks(0.45, 0.7)).toEqual([0.4, 0.5, 0.6, 0.7, 0.8]);
    expect(chanceTicks(0.5, 0.5)).toEqual([0.4, 0.5, 0.6]);
    expect(chanceTicks(0.02, 0.98)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});
