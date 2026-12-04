import { describe, expect, it } from "vitest";
import { MARKET_KEYS, MARKETS } from "../src/lib/markets";
import { lotsBought, perpsRange, smallestTrade } from "../src/lib/smallestTrade";

const BTC_TODAY = 50_577_000_000n;
const BTC_HIGH = 200_000_000_000n;
const card = { min: 5_000_000n, max: 9_940_000n };

describe("the smallest trade is Phoenix's: one lot of the market", () => {
  it("a lot is 0.01 SOL, 0.0001 BTC and 0.001 ETH (Phoenix mainnet, 2026-12-04)", () => {
    expect(MARKET_KEYS.map((m) => MARKETS[m].lotDecimals)).toEqual([2, 4, 3]);
  });

  it("counts whole lots: $5 at 2x buys one 0.0001 BTC lot at $50,577 and none at $200,000", () => {
    expect(lotsBought({ principal: 5_000_000n, leverage: 2, price: BTC_TODAY, lotDecimals: 4 })).toBe(1n);
    expect(lotsBought({ principal: 5_000_000n, leverage: 2, price: BTC_HIGH, lotDecimals: 4 })).toBe(0n);
  });

  it("asks for one lot at a price 5% higher, split by the leverage, to the cent above", () => {
    expect(smallestTrade({ market: "BTC", leverage: 2, price: BTC_TODAY, room: "offered" })).toBe(2_660_000n);
    expect(smallestTrade({ market: "BTC", leverage: 10, price: BTC_TODAY, room: "offered" })).toBe(540_000n);
    expect(smallestTrade({ market: "SOL", leverage: 2, price: 64_510_000n, room: "offered" })).toBe(340_000n);
    expect(smallestTrade({ market: "ETH", leverage: 2, price: 1_552_200_000n, room: "offered" })).toBe(
      820_000n,
    );
  });

  it("what it asks for still buys a lot after the price rises 5%", () => {
    for (const market of MARKET_KEYS) {
      for (const leverage of [2, 3, 5, 10]) {
        const price = 123_456_789_000n;
        const principal = smallestTrade({ market, leverage, price, room: "offered" });
        const lotDecimals = MARKETS[market].lotDecimals;
        expect(lotsBought({ principal, leverage, price: (price * 105n) / 100n, lotDecimals })).toBe(1n);
      }
    }
  });
});

describe("the check before the Deposit asks for less room than the ticket offered", () => {
  it("passes the ticket's smallest amount after the price has risen 2.5%, and still buys a lot 2% later", () => {
    for (const market of MARKET_KEYS) {
      for (const leverage of [2, 3, 5, 10]) {
        const price = 123_456_789_000n;
        const offered = smallestTrade({ market, leverage, price, room: "offered" });
        const later = (price * 1025n) / 1000n;
        const checked = smallestTrade({ market, leverage, price: later, room: "checked" });
        expect(offered).toBeGreaterThanOrEqual(checked);
        const lotDecimals = MARKETS[market].lotDecimals;
        expect(lotsBought({ principal: checked, leverage, price: (later * 102n) / 100n, lotDecimals })).toBe(
          1n,
        );
      }
    }
  });
});

describe("a Card that can borrow up to $9.94", () => {
  it("trades every market today from the smallest Loan, $5", () => {
    for (const market of MARKET_KEYS) {
      const price = { SOL: 64_510_000n, BTC: BTC_TODAY, ETH: 1_552_200_000n }[market];
      expect(perpsRange(card, smallestTrade({ market, leverage: 2, price, room: "offered" }))).toEqual(card);
    }
  });

  it("is refused BTC at 2x when a lot costs $20, and trades it at 3x from $7", () => {
    expect(
      perpsRange(card, smallestTrade({ market: "BTC", leverage: 2, price: BTC_HIGH, room: "offered" })),
    ).toBeUndefined();
    expect(
      perpsRange(card, smallestTrade({ market: "BTC", leverage: 3, price: BTC_HIGH, room: "offered" })),
    ).toEqual({
      min: 7_000_000n,
      max: 9_940_000n,
    });
  });

  it("has no floor of its own before the price is read", () => {
    expect(perpsRange(card, undefined)).toEqual(card);
  });
});
