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
export const MY_TOKENS_LIMITS = { rows: 30, dustUsd: 1 } as const;

/** Why a held token has no link: Packs open only on a token that has a price. */
export const NO_PRICE_REASON = "No price yet, so no Packs.";
/** The same, as its tile says it where a priced token shows its value: the head, and the note under it. */
export const NO_PRICE_WORDS = { head: "No price yet", note: "no Packs" } as const;

/**
 * The rows of My tokens: a token whose page is published first, then by the dollars held, a token with no price last.
 * `more` counts the held tokens the cap leaves out, `dust` the ones left out for being worth under the floor.
 */
export function myTokens(
  held: HeldToken[],
  published: ReadonlySet<string>,
): { tokens: HeldToken[]; more: number; dust: number } {
  const worth = (t: HeldToken) => t.valueUsd ?? -1;
  const rows = held
    .filter(
      (t) => published.has(t.mint) || t.valueUsd === undefined || t.valueUsd >= MY_TOKENS_LIMITS.dustUsd,
    )
    .toSorted((a, b) => Number(published.has(b.mint)) - Number(published.has(a.mint)) || worth(b) - worth(a));
  return {
    tokens: rows.slice(0, MY_TOKENS_LIMITS.rows),
    more: Math.max(0, rows.length - MY_TOKENS_LIMITS.rows),
    dust: held.length - rows.length,
  };
}
