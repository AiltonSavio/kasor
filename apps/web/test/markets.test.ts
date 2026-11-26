import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildIncreaseRequest } from "../src/lib/jupiter";
import { DEFAULT_MARKET, MARKET_KEYS, MARKETS, marketOf } from "../src/lib/markets";
import { candlesUrl } from "../src/lib/priceHistory";
import { markTrade, openSimulatedTrade, parseStoredTrade, spotUrl } from "../src/lib/trade";

describe("the one table of perp markets", () => {
  it("has SOL, BTC and ETH, each with a Coinbase product, a logo and a Jupiter asset and market", () => {
    expect(MARKET_KEYS).toEqual(["SOL", "BTC", "ETH"]);
    for (const key of MARKET_KEYS) {
      const m = MARKETS[key];
      expect(m.key).toBe(key);
      expect(m.coinbaseProduct).toBe(`${key}-USD`);
      expect(m.logo).toMatch(/^\/assets\/[a-z]+\.svg$/);
      expect(existsSync(new URL(`../public${m.logo}`, import.meta.url))).toBe(true);
      expect(m.jupiterAsset).toBe(key);
      expect(m.jupiterMarketMint).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    }
  });
  it("starts on SOL, and an unknown or missing market reads as SOL", () => {
    expect(DEFAULT_MARKET).toBe("SOL");
    expect(marketOf(undefined).key).toBe("SOL");
    expect(marketOf("DOGE").key).toBe("SOL");
    expect(marketOf("ETH").key).toBe("ETH");
  });
});

describe("price sources per market", () => {
  it("asks Coinbase for the chosen market's spot price and candles", () => {
    expect(spotUrl("BTC")).toBe("https://api.coinbase.com/v2/prices/BTC-USD/spot");
    expect(spotUrl("ETH")).toBe("https://api.coinbase.com/v2/prices/ETH-USD/spot");
    expect(candlesUrl("BTC", 60, "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z")).toBe(
      "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=2026-11-23T10:00:00Z&end=2026-11-23T11:00:00Z",
    );
  });
});

describe("the simulated trade per market: profit and liquidation", () => {
  const open = (market: "SOL" | "BTC" | "ETH", side: "long" | "short", entry: bigint) =>
    openSimulatedTrade({
      card: "c",
      loanNumber: 7n,
      market,
      side,
      leverage: 3,
      collateral: 30_000_000n,
      entryPrice: entry,
      now: 0,
    });

  it("a 3x BTC long on $30 gains $9.00 when BTC rises 10%, and is liquidated a third below", () => {
    const t = open("BTC", "long", 60_000_000_000n);
    const m = markTrade(t, 66_000_000_000n);
    expect(m.pnl).toBe(9_000_000n);
    expect(m.value).toBe(99_000_000n);
    expect(markTrade(t, 60_000_000_000n).liquidationPrice).toBe(40_000_000_000n);
  });
  it("a 3x ETH short gains when ETH falls and is liquidated a third above", () => {
    const t = open("ETH", "short", 1_800_000_000n);
    expect(markTrade(t, 1_620_000_000n).pnl).toBe(9_000_000n);
    expect(markTrade(t, 1_800_000_000n).liquidationPrice).toBe(2_400_000_000n);
  });
  it("a 3x BTC short loses when BTC rises", () => {
    expect(markTrade(open("BTC", "short", 60_000_000_000n), 63_000_000_000n).pnl).toBe(-4_500_000n);
  });
  it("records its market", () => {
    expect(open("ETH", "long", 1n).market).toBe("ETH");
  });
});

describe("a trade the browser remembered before markets existed", () => {
  it("has no market and reads as SOL", () => {
    const old = JSON.stringify({
      simulated: true,
      card: "c",
      side: "long",
      leverage: 5,
      collateral: "30000000",
      status: "open",
      requestedAt: 1,
      entryPrice: "70000000",
      filledAt: 2,
    });
    expect(parseStoredTrade(old).market).toBe("SOL");
  });
  it("keeps a recorded market", () => {
    const stored = JSON.stringify({
      simulated: true,
      card: "c",
      market: "BTC",
      side: "long",
      leverage: 3,
      collateral: "30000000",
      status: "open",
      requestedAt: 1,
    });
    expect(parseStoredTrade(stored).market).toBe("BTC");
  });
});

describe("the Jupiter Perps request per market", () => {
  const wallet = "Hk8L4ScWRYhtEbTcZDVfPwuAA1hqQaK7ShqH2ZKEShab";
  for (const market of MARKET_KEYS) {
    for (const side of ["long", "short"] as const) {
      it(`${market} ${side}: names the market's asset, the collateral, the side and the leverage`, () => {
        expect(buildIncreaseRequest({ wallet, market, principal: 30_000_000n, side, leverage: 3 })).toEqual({
          asset: market,
          inputToken: "USDC",
          inputTokenAmount: "30000000",
          side,
          maxSlippageBps: "200",
          leverage: "3",
          walletAddress: wallet,
        });
      });
    }
    it(`${market}: still refuses collateral under $10`, () => {
      expect(() =>
        buildIncreaseRequest({ wallet, market, principal: 9_999_999n, side: "long", leverage: 2 }),
      ).toThrow(/\$10/);
    });
  }
});

describe("what the borrow sheet shows before the order: entry, size and liquidation", () => {
  it("quotes a 3x BTC long on $30 at $60,000: entry is the price, size $90, liquidation a third below", async () => {
    const { tradeQuote } = await import("../src/lib/trade");
    expect(tradeQuote({ side: "long", leverage: 3, principal: 30_000_000n, price: 60_000_000_000n })).toEqual(
      {
        entry: 60_000_000_000n,
        size: 90_000_000n,
        liquidation: 40_000_000_000n,
      },
    );
  });
  it("quotes a 5x ETH short: liquidation a fifth above", async () => {
    const { tradeQuote } = await import("../src/lib/trade");
    expect(tradeQuote({ side: "short", leverage: 5, principal: 10_000_000n, price: 1_800_000_000n })).toEqual(
      {
        entry: 1_800_000_000n,
        size: 50_000_000n,
        liquidation: 2_160_000_000n,
      },
    );
  });
  it("is the same liquidation price the live Card shows", async () => {
    const { tradeQuote } = await import("../src/lib/trade");
    const quote = tradeQuote({ side: "long", leverage: 10, principal: 20_000_000n, price: 73_320_000n });
    const trade = openSimulatedTrade({
      card: "c",
      loanNumber: 7n,
      market: "SOL",
      side: "long",
      leverage: 10,
      collateral: 20_000_000n,
      entryPrice: 73_320_000n,
      now: 0,
    });
    expect(markTrade(trade, 73_320_000n).liquidationPrice).toBe(quote?.liquidation);
  });
  it("has no quote without a price", async () => {
    const { tradeQuote } = await import("../src/lib/trade");
    expect(
      tradeQuote({ side: "long", leverage: 3, principal: 30_000_000n, price: undefined }),
    ).toBeUndefined();
  });
});
