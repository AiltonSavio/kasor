import type { Attribution, FoundToken } from "./token";

/** A token the wallet holds: a found token, with what the holding is worth when CoinGecko prices it. */
export type HeldToken = FoundToken & {
  valueUsd?: number;
  /** The value in the Player's money, as the screen writes it. */
  value?: string;
};

export type HeldTokens = {
  wallet: string;
  tokens: HeldToken[];
  /** Tokens past the most one read prices: held, but not in `tokens`. */
  notRead: number;
  attribution: Attribution;
};

/** My tokens shows at most `rows` tokens, and none worth under `dustUsd` unless its page is published. */
export const MY_TOKENS = { rows: 30, dustUsd: 1 } as const;

/**
 * The rows of My tokens: a token whose page is published first, then by the dollars held, a token with no price last.
 * `more` counts the held tokens left out by the cap, not the dust.
 */
export function myTokens(
  held: HeldToken[],
  published: ReadonlySet<string>,
): { tokens: HeldToken[]; more: number } {
  const worth = (t: HeldToken) => t.valueUsd ?? -1;
  const rows = held
    .filter((t) => published.has(t.mint) || t.valueUsd === undefined || t.valueUsd >= MY_TOKENS.dustUsd)
    .toSorted((a, b) => Number(published.has(b.mint)) - Number(published.has(a.mint)) || worth(b) - worth(a));
  return { tokens: rows.slice(0, MY_TOKENS.rows), more: Math.max(0, rows.length - MY_TOKENS.rows) };
}
