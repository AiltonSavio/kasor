/**
 * The perp markets a Card can be borrowed into, in one table: everything that names a market (the borrow sheet, the
 * simulated trade, the price chart, the position line, Your Cards, the Jupiter request) reads it from here.
 */
export type MarketKey = "SOL" | "BTC" | "ETH";

export type Market = {
  key: MarketKey;
  /** The Coinbase product whose price the simulated trade follows and the chart draws. */
  coinbaseProduct: string;
  /** The asset's logo, served from `public/assets/` (the cryptocurrency-icons package, CC0). */
  logo: string;
  /** The `asset` of Jupiter Perps' open-position request. */
  jupiterAsset: string;
  /** The market's token mint on Jupiter Perps. */
  jupiterMarketMint: string;
};

export const MARKETS: Record<MarketKey, Market> = {
  SOL: {
    key: "SOL",
    coinbaseProduct: "SOL-USD",
    logo: "/assets/sol.svg",
    jupiterAsset: "SOL",
    jupiterMarketMint: "So11111111111111111111111111111111111111112",
  },
  BTC: {
    key: "BTC",
    coinbaseProduct: "BTC-USD",
    logo: "/assets/btc.svg",
    jupiterAsset: "BTC",
    jupiterMarketMint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
  },
  ETH: {
    key: "ETH",
    coinbaseProduct: "ETH-USD",
    logo: "/assets/eth.svg",
    jupiterAsset: "ETH",
    jupiterMarketMint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
  },
};

export const MARKET_KEYS = Object.keys(MARKETS) as MarketKey[];
export const DEFAULT_MARKET: MarketKey = MARKET_KEYS[0] ?? "SOL";

/** The market for a stored or unknown key: anything that is not one of ours, including none, is the default. */
export function marketOf(key: string | undefined): Market {
  return MARKETS[(key as MarketKey) in MARKETS ? (key as MarketKey) : DEFAULT_MARKET];
}
