import { describe, expect, it } from "vitest";
import { glowClass, pnlText, positionState, positionWord } from "../src/lib/position";

describe("profit, loss or flat", () => {
  it("is profit above a cent, loss below minus a cent, flat within a cent", () => {
    expect(positionState(8_400_000n)).toBe("profit");
    expect(positionState(-3_100_000n)).toBe("loss");
    expect(positionState(0n)).toBe("flat");
    expect(positionState(10_000n)).toBe("flat");
    expect(positionState(-10_000n)).toBe("flat");
    expect(positionState(10_001n)).toBe("profit");
    expect(positionState(-10_001n)).toBe("loss");
  });
  it("gives the glow class: green for profit, red for loss, none otherwise", () => {
    expect(glowClass("profit")).toBe("glow-profit");
    expect(glowClass("loss")).toBe("glow-loss");
    expect(glowClass("flat")).toBe("");
    expect(glowClass(undefined)).toBe("");
  });
  it("writes the sign and the word, so it reads without colour", () => {
    expect(pnlText(8_400_000n)).toEqual({ word: "Profit", amount: "+$8.40", state: "profit" });
    expect(pnlText(-3_100_000n)).toEqual({ word: "Loss", amount: "−$3.10", state: "loss" });
    expect(pnlText(0n)).toEqual({ word: "Profit or loss", amount: "$0.00", state: "flat" });
    expect(pnlText(9_000n)).toEqual({ word: "Profit or loss", amount: "$0.00", state: "flat" });
    expect(pnlText(-9_000n)).toEqual({ word: "Profit or loss", amount: "$0.00", state: "flat" });
  });
  it("names a position by direction and leverage", () => {
    expect(positionWord("long", 5)).toBe("Long 5x");
    expect(positionWord("short", 10)).toBe("Short 10x");
  });
});

describe("cents", () => {
  it("always shows two decimals", async () => {
    const { cents } = await import("../src/lib/position");
    expect(cents(8_400_000n)).toBe("$8.40");
    expect(cents(8_000_000n)).toBe("$8.00");
    expect(cents(1_234_560_000n)).toBe("$1,234.56");
    expect(cents(4_999n)).toBe("$0.00");
    expect(cents(5_000n)).toBe("$0.01");
  });
});
