import { describe, expect, it } from "vitest";
import { popoverPlacement } from "../src/lib/popover";

const view = { width: 390, height: 844 };
const pop = { width: 300, height: 120 };

describe("popoverPlacement", () => {
  it("centres on the button when there is room", () => {
    const b = { left: 175, width: 24, top: 300, bottom: 324 };
    const { left, above } = popoverPlacement(b, pop, view);
    expect(b.left + left).toBe(37); // 187 centre - 150
    expect(above).toBe(false);
  });

  it("stays 12px inside the left edge", () => {
    const b = { left: 20, width: 24, top: 300, bottom: 324 };
    expect(b.left + popoverPlacement(b, pop, view).left).toBe(12);
  });

  it("stays 12px inside the right edge", () => {
    const b = { left: 350, width: 24, top: 300, bottom: 324 };
    expect(b.left + popoverPlacement(b, pop, view).left).toBe(78); // 390 - 12 - 300
  });

  it("grows out of the button: the origin is where the button sits along the popover", () => {
    const b = { left: 350, width: 24, top: 300, bottom: 324 };
    const { left, originX } = popoverPlacement(b, pop, view);
    expect(left).toBe(-272);
    expect(originX).toBe(284); // the button's centre, 12 + 272 from the popover's left edge
  });

  it("opens above when it does not fit below and there is more room above", () => {
    const b = { left: 175, width: 24, top: 760, bottom: 784 };
    expect(popoverPlacement(b, pop, view).above).toBe(true);
  });

  it("stays below when neither side fits better", () => {
    const b = { left: 175, width: 24, top: 100, bottom: 124 };
    expect(popoverPlacement(b, { width: 300, height: 900 }, view).above).toBe(false);
  });
});
