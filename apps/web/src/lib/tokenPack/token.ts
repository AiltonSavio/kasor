import type { Network } from "../config";

/** A token a Player may receive: named by the Solana cluster it lives on and its full mint, never by its ticker. */
export type TokenIdentity = {
  network: Network;
  mint: string;
  name: string;
  symbol: string;
  image?: string;
  decimals: number;
};

/** What a token is called and looks like: all its page shows of it when it has no price. */
export type TokenNames = Pick<TokenIdentity, "mint" | "name" | "symbol" | "image">;

/** Whether a Pack can be opened for a destination token, as `packEligibility` on the server judges it. */
export type Eligibility = "available" | "limited" | "unavailable";

export type PackEligibility = {
  state: Eligibility;
  reason: string;
  /** Limited only: the sales a swap can't take now, from just above this many USDC base units, and their chance. */
  unquotable?: { aboveUsdc: string; chance: number };
};

/** A token a search found: on Solana, or on another network and not supported. */
export type FoundToken = {
  /** The network's name ("Solana", "Ethereum"). */
  chain: string;
  /** Its full address on that network: a mint on Solana. */
  mint: string;
  name: string;
  symbol: string;
  image?: string;
  liquidityUsd: number;
  /** CoinGecko lists it as a coin: a copycat sharing its ticker is not. */
  listed: boolean;
  supported: boolean;
  reason?: string;
};

export type Attribution = { text: string; url: string };

export type FindReport = { query: string; tokens: FoundToken[]; note?: string; attribution: Attribution };

export type TokenPackRow = {
  code: string;
  name: string;
  franchise: { id: string; label: string };
  price: number;
  eligibility: PackEligibility;
};

export type TokenPacksReport = {
  token: TokenIdentity;
  /** CoinGecko's price for it, in dollars. */
  priceUsd?: number;
  /** When the prices and routes the verdicts stand on were read. */
  checkedAt: number;
  /** Why no Pack can be opened for this token at all, when that is the token's doing. */
  problem?: string;
  /** Swaps run on mainnet only: on devnet the routes are read from mainnet and no sale is swapped. */
  swapsLive: boolean;
  /** A bounded set of quotes is still being collected for this catalogue. */
  checkingRoutes?: boolean;
  packs: TokenPackRow[];
  attribution: Attribution;
};
