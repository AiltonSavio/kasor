import type { ATTRIBUTION } from "../coingeckoCredit";
import { formatCents, formatShareDollars } from "../money";
import { tokenPriceWords } from "../ribbon";

/** A token whose owner published its page on Kasor, with its market and the page's figures. */
export type ClaimedToken = {
  mint: string;
  name: string;
  symbol: string;
  image?: string;
  /** From CoinGecko; absent when it has no price for the token or can't be read. */
  priceUsd?: number;
  marketCapUsd?: number;
  /** When the page went live; absent for a page published before Kasor kept the time. */
  claimedAt?: number;
  /** Delivered Packs opened from the page, ever and in the last seven days. */
  packs: number;
  recentPacks: number;
  /** USDC base units: what the Packs cost, and the owner's share of their Pack Fee. */
  volume: string;
  earned: string;
};

export type ClaimedList = { tokens: ClaimedToken[]; attribution: typeof ATTRIBUTION };

export const CLAIMED_TOKENS_API = "/api/tokens/claimed";

export const CLAIMED_SORTS = ["hot", "new", "volume"] as const;
export type ClaimedSort = (typeof CLAIMED_SORTS)[number];

const compare = (a: bigint, b: bigint) => (a > b ? -1 : a < b ? 1 : 0);
const RULES: Record<ClaimedSort, (a: ClaimedToken, b: ClaimedToken) => number> = {
  hot: (a, b) => b.recentPacks - a.recentPacks || b.packs - a.packs,
  new: (a, b) => (b.claimedAt ?? -1) - (a.claimedAt ?? -1),
  volume: (a, b) => compare(BigInt(a.volume), BigInt(b.volume)) || b.packs - a.packs,
};
/** The tokens in the order a sort names: most ripped this week, newest claim, or most volume. */
export const claimedOrder = (tokens: ClaimedToken[], sort: ClaimedSort) => tokens.toSorted(RULES[sort]);

/** How many tokens it takes to draw a table: fewer are drawn as cards, so a short list never looks empty. */
const TABLE_FROM = 10;
export const claimedLayout = (count: number) => (count < TABLE_FROM ? "cards" : "table");

const NONE = "–";
const compactUsd = (usd: number) =>
  `$${usd.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 3 })}`;
const day = (at: number) =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** A token's figures as the list shows them, in its column order; the Kasor ones in the owner's own words. */
export function claimedFigures(token: ClaimedToken): { label: string; value: string; kasor?: true }[] {
  return [
    { label: "Price", value: token.priceUsd === undefined ? NONE : tokenPriceWords(token.priceUsd) },
    { label: "Market cap", value: token.marketCapUsd === undefined ? NONE : compactUsd(token.marketCapUsd) },
    { label: "Packs 7d", value: String(token.recentPacks), kasor: true },
    { label: "Packs", value: String(token.packs), kasor: true },
    { label: "Volume", value: formatCents(BigInt(token.volume)), kasor: true },
    { label: "Owner earned", value: formatShareDollars(BigInt(token.earned)), kasor: true },
    { label: "Claimed", value: token.claimedAt === undefined ? NONE : day(token.claimedAt) },
  ];
}
