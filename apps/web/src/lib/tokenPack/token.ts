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
};

export type TokenPacksReport = {
  token: TokenIdentity;
  /** CoinGecko's price for it, in dollars. */
  priceUsd?: number;
  /** When CoinGecko was asked for the price. */
  checkedAt: number;
  /** What the token's creator can still do to it (`creatorPowers`): said beside a sale into it, stopping nothing. */
  creatorCan?: string;
  /** Only a live swap may request a Jupiter transaction. */
  swapsLive: boolean;
  packs: TokenPackRow[];
  attribution: Attribution;
};
