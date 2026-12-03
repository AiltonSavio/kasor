export type MarketKey = "SOL" | "BTC" | "ETH";

export type Market = {
  key: MarketKey;
  coinbaseProduct: string;
  logo: string;
  jupiterAsset: string;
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

export function marketOf(key: string | undefined): Market {
  return MARKETS[(key as MarketKey) in MARKETS ? (key as MarketKey) : DEFAULT_MARKET];
}
