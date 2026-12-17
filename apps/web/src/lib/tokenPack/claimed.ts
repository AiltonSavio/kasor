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

/** How many tokens it takes to draw a table: fewer are drawn as tiles, so a short list never looks empty. */
const TABLE_FROM = 10;
export const claimedLayout = (count: number) => (count < TABLE_FROM ? "tiles" : "table");

const NONE = "–";
const compactUsd = (usd: number) =>
  `$${usd.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 3 })}`;
const day = (at: number) =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const COLUMNS: { label: string; kasor?: true; value: (token: ClaimedToken) => string }[] = [
  { label: "Price", value: (t) => (t.priceUsd === undefined ? NONE : tokenPriceWords(t.priceUsd)) },
  { label: "Market cap", value: (t) => (t.marketCapUsd === undefined ? NONE : compactUsd(t.marketCapUsd)) },
  { label: "Packs 7d", kasor: true, value: (t) => String(t.recentPacks) },
  { label: "Packs", kasor: true, value: (t) => String(t.packs) },
  // Volume and earnings in the formats the owner's own page uses.
  { label: "Volume", kasor: true, value: (t) => formatCents(BigInt(t.volume)) },
  { label: "Owner earned", kasor: true, value: (t) => formatShareDollars(BigInt(t.earned)) },
  { label: "Claimed", value: (t) => (t.claimedAt === undefined ? NONE : day(t.claimedAt)) },
];
export const CLAIMED_COLUMNS = COLUMNS.map((c) => c.label);

/** A token's figures as the list shows them, in `CLAIMED_COLUMNS` order; `kasor` marks Kasor's own. */
export const claimedFigures = (token: ClaimedToken) =>
  COLUMNS.map(({ label, kasor, value }) => ({ label, value: value(token), kasor }));
