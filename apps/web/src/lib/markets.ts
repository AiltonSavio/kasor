export type MarketKey = "SOL" | "BTC" | "ETH";

export type Market = {
  key: MarketKey;
  coinbaseProduct: string;
  logo: string;
  /** Phoenix's `baseLotsDecimals`: one lot is 10^-lotDecimals of the asset. */
  lotDecimals: number;
};

export const MARKETS: Record<MarketKey, Market> = {
  SOL: {
    key: "SOL",
    coinbaseProduct: "SOL-USD",
    logo: "/assets/sol.svg",
    lotDecimals: 2,
  },
  BTC: {
    key: "BTC",
    coinbaseProduct: "BTC-USD",
    logo: "/assets/btc.svg",
    lotDecimals: 4,
  },
  ETH: {
    key: "ETH",
    coinbaseProduct: "ETH-USD",
    logo: "/assets/eth.svg",
    lotDecimals: 3,
  },
};

export const MARKET_KEYS = Object.keys(MARKETS) as MarketKey[];
export const DEFAULT_MARKET: MarketKey = MARKET_KEYS[0] ?? "SOL";

export function marketOf(key: string | undefined): Market {
  return MARKETS[(key as MarketKey) in MARKETS ? (key as MarketKey) : DEFAULT_MARKET];
}
