import { describe, expect, it } from "vitest";
import { marketQuote, poolAt, yesPrice } from "../src/lib/pm/market";

const NOW = 1_800_000_000;

describe("a pool set on the pm-AMM curve at a price (fixtures)", () => {
  // a deep pool (about $5,700 at work), so $5 barely moves the price
  it.each([0.12, 0.5, 0.81])("quotes Yes at %s and pays about a share a dollar at that price", (price) => {
    const market = {
      ...poolAt(price, 50_000_000, 13_020, NOW),
      market: "m",
      title: "t",
      winner: 0,
      creator: "c",
      mint: "m",
    };
    expect(yesPrice(market, NOW)).toBeCloseTo(price, 4);
    // $5 less the 2% fee buys $4.90 of Yes at the price, a little less for the price it moves
    const shares = marketQuote(market, "yes", 5_000_000, NOW).payout / 1e6;
    expect(shares).toBeLessThan(4.9 / price);
    expect(shares).toBeGreaterThan((4.9 / price) * 0.99);
  });
});
