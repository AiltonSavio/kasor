import { PRODUCT_NAME } from "./brand";

/** The home's browser title and link preview: the brand and what it is, in one line. */
export const HOME_PAGE_TITLE = `${PRODUCT_NAME}: Card Packs for every token community`;

/** Every page's title: its own name, then the brand. */
export const pageTitle = (page: string) => `${page} | ${PRODUCT_NAME}`;

const UNITS = [
  { at: 1e12, mark: "T" },
  { at: 1e9, mark: "B" },
  { at: 1e6, mark: "M" },
  { at: 1e3, mark: "K" },
] as const;

/** `scaled` as a title reads it: a decimal below 100, whole above. */
const roundedScale = (scaled: number) => (scaled >= 100 ? Math.round(scaled) : Math.round(scaled * 10) / 10);

/** A dollar figure as a title reads it: $2.1B, $170K, $950. A figure that rounds up to the next unit says so: $1K. */
export function compactUsd(usd: number): string {
  const from = UNITS.findIndex((unit) => usd >= unit.at);
  if (from < 0) return Math.round(usd) < 1000 ? `$${Math.round(usd)}` : `$1K`;
  for (let at = from; at >= 0; at--) {
    const unit = UNITS[at] as (typeof UNITS)[number];
    const rounded = roundedScale(usd / unit.at);
    if (rounded < 1000 || at === 0) return `$${rounded}${unit.mark}`;
  }
  return `$${usd}`;
}

/** A token as a link preview and the wallet chooser know it: from CoinGecko's listing, by its ticker and name. */
export type PreviewToken = { symbol: string; name?: string; image?: string; marketCapUsd?: number };
type PackFacts = { name: string; price: number };

/** What a token is called in a sentence: its name, by its ticker when it has none. */
export const tokenWords = (token: Pick<PreviewToken, "symbol" | "name">) => token.name || token.symbol;

/** What a token page is called in a title: its owner's page title, else its ticker; none when it has neither. */
const tokenLabel = (
  token: Partial<Pick<PreviewToken, "symbol">> | undefined,
  ownerTitle: string | undefined,
) => ownerTitle || token?.symbol || undefined;

/** A token page's browser title: "WIF $2.1B | Kasor", the owner's page title in place of the ticker when set. */
export function tokenPageTitle(
  token: (Partial<Pick<PreviewToken, "symbol" | "marketCapUsd">> & { ownerTitle?: string }) | undefined,
): string {
  const label = tokenLabel(token, token?.ownerTitle);
  if (!token || !label) return pageTitle("Token Packs");
  return pageTitle(token.marketCapUsd ? `${label} ${compactUsd(token.marketCapUsd)}` : label);
}

/**
 * A token page's words in chats and posts. `title` is the browser tab's and never names a Pack, so the tab stays true
 * whichever Pack the page is on; `previewTitle` is the link preview's and names the linked Pack and its price.
 */
export function linkWords(facts: { token?: PreviewToken; ownerTitle?: string; pack?: PackFacts }) {
  const { token, pack } = facts;
  const on = tokenLabel(token, facts.ownerTitle);
  const who = facts.ownerTitle || (token && tokenWords(token)) || "this token";
  const title = tokenPageTitle({ ...token, ownerTitle: facts.ownerTitle });
  const packs = `Rip graded card Packs with ${who} on Kasor.`;
  if (!on || !pack) return { title, previewTitle: title, description: packs };
  const cost = `$${pack.price}`;
  return {
    title,
    previewTitle: pageTitle(`${pack.name} ${cost} on ${on}`),
    description: `Rip ${pack.name}, a ${cost} graded card Pack, with ${who} on Kasor.`,
  };
}

/**
 * The address of a link preview's picture. It names the page's revision and the Pack it draws, so a changed page or
 * another Pack is a new address that chats and posts fetch afresh.
 */
export const previewPictureUrl = (mint: string, page?: { revision: number }, pack?: { code: string }) =>
  `/tokens/${mint}/share-image?v=${page?.revision ?? 0}${pack ? `&pack=${encodeURIComponent(pack.code)}` : ""}`;

/** The wallet chooser's title: what the buyer is about to open, from the token and, when the page sells it, the Pack. */
export function openTitle(facts: {
  token?: Partial<Pick<PreviewToken, "symbol">>;
  ownerTitle?: string;
  pack?: PackFacts;
}) {
  const on = tokenLabel(facts.token, facts.ownerTitle);
  if (!on) return pageTitle("Open in a wallet");
  return pageTitle(facts.pack ? `Open ${facts.pack.name} $${facts.pack.price} on ${on}` : `Open ${on} Packs`);
}
