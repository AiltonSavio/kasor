import type { ATTRIBUTION } from "../coingeckoCredit";
import { formatCents } from "../money";
import { tokenPriceWords } from "../ribbon";

/**
 * A token in Kasor's list, with its market: a Claimed token with its page's figures, a token Packs were opened for from
 * no page, or one of Solana's largest by market cap that has neither yet (all its figures zero).
 */
export type ClaimedToken = {
  mint: string;
  name: string;
  symbol: string;
  image?: string;
  /** True when the name/ticker/icon came from creator-chosen on-chain metadata rather than CoinGecko. */
  fromMetadata?: true;
  /** From CoinGecko; absent when it has no price for the token or can't be read. */
  priceUsd?: number;
  marketCapUsd?: number;
  /** Whether the token's page is published: only then are there an owner and a claim date. */
  claimed: boolean;
  /** When the page went live; absent for a page published before Kasor kept the time. */
  claimedAt?: number;
  /** Codes of the Packs its page offers. Absent without a page. */
  offers?: string[];
  /** Delivered Packs opened for the token (from its page, once claimed), ever and in the last seven days. */
  packs: number;
  recentPacks: number;
  /** USDC base units: what the Packs cost. */
  volume: string;
};

/** A token as the server that keeps the pages lists it, before CoinGecko names and prices it. */
export type ClaimedPage = Pick<
  ClaimedToken,
  "mint" | "claimed" | "claimedAt" | "offers" | "packs" | "recentPacks" | "volume"
>;

export type ClaimedList = { tokens: ClaimedToken[]; attribution: typeof ATTRIBUTION };

export const CLAIMED_TOKENS_API = "/api/tokens/claimed";

export const CLAIMED_SORTS = ["hot", "new", "volume"] as const;
export type ClaimedSort = (typeof CLAIMED_SORTS)[number];

const compare = (a: bigint, b: bigint) => (a > b ? -1 : a < b ? 1 : 0);
// Ties go to the larger market cap; a token with no market cap sorts after every token that has one.
const tie = (a: ClaimedToken, b: ClaimedToken) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1);
const RULES: Record<ClaimedSort, (a: ClaimedToken, b: ClaimedToken) => number> = {
  hot: (a, b) => b.recentPacks - a.recentPacks || b.packs - a.packs || tie(a, b),
  new: (a, b) =>
    (b.claimedAt ?? -1) - (a.claimedAt ?? -1) || Number(b.claimed) - Number(a.claimed) || tie(a, b),
  volume: (a, b) => compare(BigInt(a.volume), BigInt(b.volume)) || b.packs - a.packs || tie(a, b),
};
/** The tokens in the order a sort names: most ripped this week, newest claim, or most volume. */
export const claimedOrder = (tokens: ClaimedToken[], sort: ClaimedSort) => tokens.toSorted(RULES[sort]);

export const PAGE_SIZE = 12;
/** One page of the ordered tokens, each with its place in the whole list; a page out of range becomes the nearest. */
export function tokensPage(tokens: ClaimedToken[], asked: number) {
  const pages = Math.max(1, Math.ceil(tokens.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.trunc(asked) || 1));
  const start = (page - 1) * PAGE_SIZE;
  return {
    page,
    pages,
    tokens: tokens.slice(start, start + PAGE_SIZE).map((token, n) => ({ ...token, rank: start + n + 1 })),
  };
}

const NONE = "–";
const compactUsd = (usd: number) =>
  `$${usd.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 3 })}`;
/** `unit` is what a phone's row says after the figure, where the table has no headings. */
type Column = {
  label: string;
  kasor?: true;
  value: (token: ClaimedToken) => string;
  unit?: (token: ClaimedToken) => string;
};
const COLUMNS: Column[] = [
  { label: "Price", value: (t) => (t.priceUsd === undefined ? NONE : tokenPriceWords(t.priceUsd)) },
  { label: "Market cap", value: (t) => (t.marketCapUsd === undefined ? NONE : compactUsd(t.marketCapUsd)) },
  {
    label: "Packs 7d",
    kasor: true,
    value: (t) => String(t.recentPacks),
    unit: (t) => (t.recentPacks === 1 ? "Pack 7d" : "Packs 7d"),
  },
  { label: "Total Packs", kasor: true, value: (t) => String(t.packs), unit: () => "total" },
  // Volume in the format the owner's own page uses.
  { label: "Volume", kasor: true, value: (t) => formatCents(BigInt(t.volume)) },
];
export const CLAIMED_COLUMNS = COLUMNS.map((c) => c.label);

/** A token's figures as the list shows them, in `CLAIMED_COLUMNS` order; `kasor` marks Kasor's own. */
export const claimedFigures = (token: ClaimedToken) =>
  COLUMNS.map(({ label, kasor, value, unit }) => ({
    label,
    value: value(token),
    unit: unit?.(token),
    kasor,
  }));
