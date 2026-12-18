import { PRODUCT_NAME } from "./brand";

/** The home's browser title and link preview: the brand and what it is, in one line. */
export const HOME_PAGE_TITLE = `${PRODUCT_NAME}: rip graded card Packs with your token`;

/** Every page's title: its own name, then the brand. */
export const pageTitle = (page: string) => `${page} | ${PRODUCT_NAME}`;

const UNITS = [
  { at: 1e12, mark: "T" },
  { at: 1e9, mark: "B" },
  { at: 1e6, mark: "M" },
  { at: 1e3, mark: "K" },
] as const;

/** A dollar figure as a title reads it: $2.1B, $170K, $950. */
export function compactUsd(usd: number): string {
  const at = UNITS.findIndex((unit) => usd >= unit.at);
  if (at < 0) return `$${Math.round(usd)}`;
  let unit = UNITS[at] as (typeof UNITS)[number];
  let scaled = usd / unit.at;
  // 999,999 rounds to a thousand thousands: say it in the next unit up.
  if (Math.round(scaled * 10) / 10 >= 1000 && at > 0) {
    unit = UNITS[at - 1] as (typeof UNITS)[number];
    scaled = usd / unit.at;
  }
  return `$${scaled >= 100 ? Math.round(scaled) : Number(scaled.toFixed(1))}${unit.mark}`;
}

type TokenFacts = { symbol: string; name?: string; marketCapUsd?: number };
type PackFacts = { name: string; price: number };

/** What a token is called in a sentence: its name, by its ticker when it has none. */
export const tokenWords = (token: Pick<TokenFacts, "symbol" | "name">) => token.name || token.symbol;

/** A token page's browser title: "WIF $2.1B | Kasor", its owner's page title in place of the ticker when set. */
export function tokenPageTitle(token: (TokenFacts & { pageTitle?: string }) | undefined): string {
  if (!token) return pageTitle("Token Packs");
  const label = token.pageTitle || token.symbol;
  return pageTitle(token.marketCapUsd ? `${label} ${compactUsd(token.marketCapUsd)}` : label);
}

/** The title and description of a token page's link preview in chats and posts. */
export function linkWords(facts: { token?: TokenFacts; pageTitle?: string; pack?: PackFacts }) {
  const { token, pack } = facts;
  const who = facts.pageTitle || (token ? tokenWords(token) : "this token");
  const packs = `Rip graded card Packs with ${who} on Kasor.`;
  if (!token) return { title: tokenPageTitle(undefined), description: packs };
  if (!pack) return { title: tokenPageTitle({ ...token, pageTitle: facts.pageTitle }), description: packs };
  const on = facts.pageTitle || token.symbol;
  const cost = `$${pack.price}`;
  return {
    title: pageTitle(`${pack.name} ${cost} on ${on}`),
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
  token?: Pick<TokenFacts, "symbol">;
  pageTitle?: string;
  pack?: PackFacts;
}) {
  const on = facts.pageTitle || facts.token?.symbol;
  if (!on) return pageTitle("Open in a wallet");
  return pageTitle(facts.pack ? `Open ${facts.pack.name} $${facts.pack.price} on ${on}` : `Open ${on} Packs`);
}
