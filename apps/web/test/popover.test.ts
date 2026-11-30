import { describe, expect, it } from "vitest";
import { popoverPlacement } from "../src/lib/popover";

const view = { width: 390, height: 844 };
const pop = { width: 300, height: 120 };

describe("popoverPlacement", () => {
  it("centres on the button when there is room", () => {
    const b = { left: 175, width: 24, top: 300, bottom: 324 };
    const { left, above } = popoverPlacement(b, pop, view);
    expect(left).toBe(37); // 187 centre - 150
    expect(above).toBe(false);
  });

  it("stays 12px inside the left edge", () => {
    const b = { left: 20, width: 24, top: 300, bottom: 324 };
    expect(popoverPlacement(b, pop, view).left).toBe(12);
  });

  it("stays 12px inside the right edge", () => {
    const b = { left: 350, width: 24, top: 300, bottom: 324 };
    expect(popoverPlacement(b, pop, view).left).toBe(78); // 390 - 12 - 300
  });

  it("grows out of the button: the origin is where the button sits along the popover", () => {
    const b = { left: 350, width: 24, top: 300, bottom: 324 };
    const { left, originX } = popoverPlacement(b, pop, view);
    expect(left).toBe(78);
    expect(originX).toBe(284); // the button centre (362) relative to the box's left edge (78)
  });

  it("opens above when it does not fit below and there is more room above", () => {
    const b = { left: 175, width: 24, top: 760, bottom: 784 };
    expect(popoverPlacement(b, pop, view).above).toBe(true);
  });

  it("opens above when the action bar covers the space below the button", () => {
    const button = { left: 175, width: 24, top: 630, bottom: 654 };
    const bar = { left: 0, width: 390, top: 750, bottom: 844 };
    expect(popoverPlacement(button, pop, view, bar).above).toBe(true);
    expect(popoverPlacement(button, pop, view, { ...bar, top: 782 }).above).toBe(false); // exactly fits above the bar
  });

  it("uses the space beside a desktop action bar", () => {
    const button = { left: 60, width: 24, top: 630, bottom: 654 };
    const bar = { left: 700, width: 520, top: 700, bottom: 760 };
    expect(popoverPlacement(button, pop, { width: 1440, height: 900 }, bar).above).toBe(false);
  });

  it("keeps long text inside the window and above the actions when neither side fits", () => {
    const button = { left: 120, width: 24, top: 140, bottom: 164 };
    const bar = { left: 0, width: 390, top: 350, bottom: 500 };
    const result = popoverPlacement(button, { width: 300, height: 230 }, view, bar);
    expect(result.above).toBe(true);
    expect(result.top).toBe(0);
  });

  it("stays below when neither side fits better", () => {
    const b = { left: 175, width: 24, top: 100, bottom: 124 };
    expect(popoverPlacement(b, { width: 300, height: 900 }, view).above).toBe(false);
  });
});
