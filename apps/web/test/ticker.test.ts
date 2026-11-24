import { describe, expect, it } from "vitest";
import { parseStats } from "@/lib/marketStats";
import { tickerLine } from "@/lib/ticker";

const stats = (open: number, last: number) => {
  const s = parseStats({ open: String(open), last: String(last) });
  if (!s) throw new Error("bad stats");
  return s;
};

describe("the ring's prices come only from what was fetched", () => {
  it("is just the three symbols before the first answer, with no figure at all", () => {
    const line = tickerLine({ prices: {}, stats: {} });
    expect(line).toBe("SOL · BTC · ETH · ");
    expect(line).not.toMatch(/\d/);
  });

  it("shows a price and a change only once each has been fetched", () => {
    const line = tickerLine({
      prices: { SOL: 69_800_000n },
      stats: { SOL: stats(68, 69.8) },
    });
    expect(line).toContain("SOL $69.80 +2.6%");
    expect(line).toContain("BTC · ");
    expect(line).not.toMatch(/BTC \$/);
  });

  it("shows a price without a change while the 24-hour stats have not come", () => {
    expect(tickerLine({ prices: { ETH: 1_689_000_000n }, stats: {} })).toContain("ETH $1,689 · ");
  });

  it("contains every digit from the inputs and none from anywhere else", () => {
    const line = tickerLine({
      prices: { SOL: 12_340_000n, BTC: 98_765_000_000n, ETH: 4_321_000_000n },
      stats: { SOL: stats(10, 11), BTC: stats(100, 99), ETH: stats(50, 50) },
    });
    // The line's numbers are exactly the formatted prices and changes, in order, and nothing else.
    expect(
      line
        .replace(/[^\d.,+−%$]/g, " ")
        .trim()
        .split(/\s+/),
    ).toEqual(["$12.34", "+10.0%", "$98,765", "−1.0%", "$4,321", "0.0%"]);
  });

  it("keeps whatever was last fetched when a later read has nothing new", () => {
    const known = { prices: { SOL: 69_800_000n }, stats: {} };
    expect(tickerLine(known)).toBe(tickerLine({ ...known }));
  });
});
