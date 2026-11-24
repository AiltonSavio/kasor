import { describe, expect, it } from "vitest";
import type { PredictChoice, PredictOption } from "../src/lib/predict/markets";
import {
  betRange,
  closesIn,
  contractsAtPrice,
  eventMode,
  formatCents,
  leadPrices,
  outcomesOf,
} from "../src/lib/predict/view";

const opt = (label: string, yes: number | null, no: number | null = null, id = label): PredictOption => ({
  marketId: id,
  label,
  yesPriceUsd: yes === null ? null : BigInt(yes),
  noPriceUsd: no === null ? null : BigInt(no),
  closeTime: 2_000_000_000n,
});
const choice = (kind: PredictChoice["kind"], options: PredictOption[], title = "t"): PredictChoice => ({
  eventId: "e",
  title,
  kind,
  closeTime: 2_000_000_000n,
  options,
  fill: "keeper",
  minOrder: 5_000_000n,
  maxOrder: null,
});

describe("prices as cents", () => {
  it("rounds to the nearest cent", () => {
    expect(formatCents(540_000n)).toBe("54¢");
    expect(formatCents(544_999n)).toBe("54¢");
    expect(formatCents(545_000n)).toBe("55¢");
    expect(formatCents(30_001n)).toBe("3¢");
  });
});

describe("how an event is chosen between", () => {
  it("a game offers its two teams as the two outcomes", () => {
    const c = choice("sports", [opt("Gulls", 540_000), opt("Wolves", 460_000)]);
    expect(eventMode(c)).toBe("outcomes");
    expect(outcomesOf(c, undefined).map((o) => [o.label, o.side, o.price])).toEqual([
      ["Gulls", "yes", 540_000n],
      ["Wolves", "yes", 460_000n],
    ]);
  });

  it("an up-or-down event offers Up and Down as the two outcomes", () => {
    const c = choice("crypto", [opt("Up", 240_000), opt("Down", 770_000)], "Bitcoin Up or Down");
    expect(eventMode(c)).toBe("outcomes");
  });

  it("a price event with several strikes is chosen by strike, then Yes or No", () => {
    const c = choice("crypto", [
      opt("54,000", 940_000, 70_000),
      opt("56,000", 600_000, 410_000),
      opt("58,000", 300_000, 710_000),
    ]);
    expect(eventMode(c)).toBe("strikes");
    const outs = outcomesOf(c, c.options[1].marketId);
    expect(outs.map((o) => [o.label, o.side, o.price])).toEqual([
      ["Yes", "yes", 600_000n],
      ["No", "no", 410_000n],
    ]);
  });

  it("a side the market does not price is not an outcome", () => {
    const c = choice("crypto", [
      opt("54,000", 940_000, null),
      opt("56,000", 600_000, null),
      opt("58,000", 300_000, 710_000),
    ]);
    expect(outcomesOf(c, c.options[0].marketId).map((o) => o.side)).toEqual(["yes"]);
  });

  it("with no strike chosen yet the strike nearest 50 cents is used", () => {
    const c = choice("crypto", [
      opt("54,000", 940_000, 70_000),
      opt("56,000", 520_000, 490_000),
      opt("58,000", 300_000, 710_000),
    ]);
    expect(outcomesOf(c, undefined)[0].price).toBe(520_000n);
  });
});

describe("the leading price on a list row", () => {
  it("shows both teams of a game", () => {
    const c = choice("sports", [opt("Harbor Gulls", 540_000), opt("Ridge Wolves", 460_000)]);
    expect(leadPrices(c)).toEqual([
      { label: "Harbor Gulls", text: "54¢", tone: "neutral" },
      { label: "Ridge Wolves", text: "46¢", tone: "neutral" },
    ]);
  });

  it("shows Yes and No of the strike nearest 50 cents for a price event", () => {
    const c = choice("crypto", [opt("54,000", 940_000, 70_000), opt("56,000", 620_000, 400_000)]);
    expect(leadPrices(c)).toEqual([
      { label: "56,000 Yes", text: "62¢", tone: "profit" },
      { label: "56,000 No", text: "40¢", tone: "loss" },
    ]);
  });
});

describe("how long until it closes", () => {
  const now = 1_000_000n;
  it("says hours and days in the list's words", () => {
    expect(closesIn(now + 5n * 3600n + 60n, now)).toBe("closes in 5 h");
    expect(closesIn(now + 26n * 3600n, now)).toBe("closes in 1d 2h");
    expect(closesIn(now + 40n * 60n, now)).toBe("closes in 40 min");
    expect(closesIn(now + 20n, now)).toBe("closes in 1 min");
    expect(closesIn(now - 1n, now)).toBe("closed");
  });
});

describe("what the amount buys at the shown price, before the fee", () => {
  it("is the contracts the amount buys at that price, rounded down to a hundredth of a contract", () => {
    expect(contractsAtPrice(10_000_000n, 540_000n)).toEqual({
      contractsMicro: 18_510_000n,
      payoutUsd: 18_510_000n,
    });
    expect(contractsAtPrice(5_000_000n, 1_000_000n).contractsMicro).toBe(5_000_000n);
  });
});

describe("the amount's bounds on the Predictions tab", () => {
  it("raise the lowest to the $5 order minimum, and keep the highest", () => {
    expect(betRange({ min: 1_000_000n, max: 100_000_000n })).toEqual({ min: 5_000_000n, max: 100_000_000n });
    expect(betRange({ min: 10_000_000n, max: 100_000_000n })).toEqual({
      min: 10_000_000n,
      max: 100_000_000n,
    });
  });
  it("leave nothing to bet when the most that can be borrowed is under $5", () => {
    expect(betRange({ min: 1_000_000n, max: 4_990_000n })).toBeUndefined();
  });
});
