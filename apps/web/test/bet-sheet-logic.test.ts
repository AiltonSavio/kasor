import { describe, expect, it } from "vitest";
import { betCheck, pressKey } from "../src/lib/pm/betSheet";

const usdc = (n: number) => BigInt(Math.round(n * 100)) * 10_000n;
const typed = (keys: string[], from = "") => keys.reduce(pressKey, from);

describe("the bet sheet's keypad (ticket 99, mockup B1)", () => {
  it("types dollars and cents, as many as a price holds", () => {
    expect(typed(["1", "2", ".", "5"])).toBe("12.5");
    expect(typed(["1", ".", "2", "5", "9"])).toBe("1.25");
    expect(typed(["7", ".", "."])).toBe("7.");
  });
  it("starts a cents amount with a zero and drops a leading zero", () => {
    expect(typed(["."])).toBe("0.");
    expect(typed(["0", "0", "5"])).toBe("5");
    expect(typed(["0", ".", "5"])).toBe("0.5");
  });
  it("deletes the last key, down to nothing", () => {
    expect(typed(["back"], "12.5")).toBe("12.");
    expect(typed(["back", "back", "back"], "12")).toBe("");
  });
  it("stops at a million dollars' worth of digits", () => {
    expect(typed(["9", "9", "9", "9", "9", "9", "9"])).toBe("999999");
  });
});

describe("whether a bet can be placed", () => {
  const MIN = usdc(1);
  it("asks for a wallet first, whatever the amount", () => {
    expect(betCheck({ wallet: false, balance: undefined, amount: usdc(5), min: MIN })).toEqual({
      kind: "connect",
    });
  });
  it("waits for an amount, then for at least the smallest bet", () => {
    expect(betCheck({ wallet: true, balance: usdc(40), amount: undefined, min: MIN })).toEqual({
      kind: "empty",
    });
    expect(betCheck({ wallet: true, balance: usdc(40), amount: 0n, min: MIN })).toEqual({ kind: "empty" });
    expect(betCheck({ wallet: true, balance: usdc(40), amount: usdc(0.5), min: MIN })).toEqual({
      kind: "under",
      min: MIN,
    });
  });
  it("says how much the wallet is short", () => {
    expect(betCheck({ wallet: true, balance: usdc(3.2), amount: usdc(5), min: MIN })).toEqual({
      kind: "short",
      by: usdc(1.8),
    });
    expect(betCheck({ wallet: true, balance: 0n, amount: usdc(5), min: MIN })).toEqual({
      kind: "short",
      by: usdc(5),
    });
  });
  it("waits while the balance is read, and lets a covered amount through", () => {
    expect(betCheck({ wallet: true, balance: undefined, amount: usdc(5), min: MIN })).toEqual({
      kind: "reading",
    });
    expect(betCheck({ wallet: true, balance: usdc(5), amount: usdc(5), min: MIN })).toEqual({ kind: "ok" });
  });
  it("with a Card paying, checks the amount against what the Card lends, not the wallet", () => {
    const lends = { min: usdc(5), max: usdc(32.13) };
    expect(betCheck({ wallet: true, balance: 0n, amount: usdc(10), min: MIN, lends })).toEqual({
      kind: "ok",
    });
    expect(betCheck({ wallet: true, balance: undefined, amount: usdc(10), min: MIN, lends })).toEqual({
      kind: "ok",
    });
    expect(betCheck({ wallet: true, balance: 0n, amount: usdc(4), min: MIN, lends })).toEqual({
      kind: "under",
      min: usdc(5),
    });
    expect(betCheck({ wallet: true, balance: 0n, amount: usdc(40), min: MIN, lends })).toEqual({
      kind: "over",
      max: usdc(32.13),
    });
  });
});
