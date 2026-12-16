export const CREATOR_PAGES = "/token-pack/pages";
export const CREATOR_STUDIO = "/token-pack/preview";
export const HOME = "/";
export const CARDS = "/cards";
export const CHECK_WALLET = "/check-wallet";
/** Another app's pack checkout window (a popup, or a page on a phone): none of the site's own frame is drawn around it. */
export const CHECKOUT = "/checkout";
export const TERMS = "/terms";
/** The page for developers who add the pack checkout to their app, its Markdown copy, and a demo app on it. */
export const DEVELOPERS_CHECKOUT = "/developers/checkout";
export const DEVELOPERS_CHECKOUT_MD = "/developers/checkout.md";
export const CHECKOUT_DEMO = "/developers/checkout/demo";
export const LLMS_TXT = "/llms.txt";
export const TERMS_RISKS_ID = "risks";
export const TERMS_RISKS = `${TERMS}#${TERMS_RISKS_ID}`;
export const PREDICTIONS = "/predictions";
export const POSITIONS = `${PREDICTIONS}/positions`;
export const marketPath = (market: string) => `${PREDICTIONS}/${encodeURIComponent(market)}`;
export const packPath = (code: string) => `/packs/${encodeURIComponent(code)}`;
export const TOKENS = "/tokens";
/** A token's own address: its full mint, so a copied link names the same token whatever its ticker. */
export const tokenPath = (mint: string) => `${TOKENS}/${encodeURIComponent(mint)}`;
export const cardPath = (card: string) => `/cards/${encodeURIComponent(card)}`;
/** The Card's screen with the token checkout it was bought through, whose choices it offers. */
export const cardCheckoutPath = (card: string, session: string) =>
  `${cardPath(card)}?session=${encodeURIComponent(session)}`;
export const splitPackPath = (code: string) => `/packs/${encodeURIComponent(code)}/split`;
/** Pack or Pump on a pack, against this week's launches or, with `coin`, one coin. */
export const packOrPumpPath = (code: string, coin?: string) =>
  `/packs/${encodeURIComponent(code)}/pack-or-pump${coin ? `?coin=${encodeURIComponent(coin)}` : ""}`;
export const splitPath = (split: string) => `/splits/${encodeURIComponent(split)}`;
export const betPath = (bet: { card: string; loanNumber: bigint }) =>
  `/bets/${encodeURIComponent(bet.card)}/${bet.loanNumber}`;

export type Route =
  | { name: "home" }
  /** A token's page, where its Packs are: the home address with `?token=`. */
  | { name: "token-page"; mint: string }
  | { name: "pack"; code: string }
  | { name: "cards" }
  | { name: "card"; card: string }
  | { name: "ticket"; card: string }
  | { name: "bet"; card: string; loanNumber: bigint }
  | { name: "creator-pages" }
  | { name: "creator-studio" }
  | { name: "check-wallet" }
  | { name: "checkout" }
  | { name: "terms" }
  | { name: "developers" }
  | { name: "checkout-demo" }
  | { name: "split"; split: string }
  | { name: "split-pack"; code: string }
  | { name: "pack-or-pump"; code: string }
  | { name: "predictions" }
  | { name: "positions" }
  | { name: "market"; market: string }
  | { name: "tokens" }
  | { name: "token"; mint: string }
  /** The old checkout page's address: it only sends an old link on to the token page. */
  | { name: "token-buy"; mint: string; code: string }
  | { name: "unknown" };

export function parseRoute(path: string): Route {
  const clean = (path.split(/[?#]/)[0] ?? "").replace(/\/+$/, "") || "/";
  const parts = clean.split("/").filter(Boolean).map(decodeURIComponent);
  const [first, second, third] = parts;
  if (parts.length === 0) {
    const mint = new URLSearchParams(path.split("#")[0]?.split("?")[1] ?? "").get("token");
    return mint === null ? { name: "home" } : { name: "token-page", mint };
  }
  if (clean === CREATOR_PAGES) return { name: "creator-pages" };
  if (clean === CREATOR_STUDIO) return { name: "creator-studio" };
  if (clean === CHECK_WALLET) return { name: "check-wallet" };
  if (clean === CHECKOUT) return { name: "checkout" };
  if (first === "terms" && parts.length === 1) return { name: "terms" };
  if (clean === DEVELOPERS_CHECKOUT) return { name: "developers" };
  if (clean === CHECKOUT_DEMO) return { name: "checkout-demo" };
  if (first === "predictions" && parts.length === 1) return { name: "predictions" };
  if (first === "predictions" && second === "positions" && parts.length === 2) return { name: "positions" };
  if (first === "predictions" && second && parts.length === 2) return { name: "market", market: second };
  if (first === "cards" && parts.length === 1) return { name: "cards" };
  if (first === "cards" && second && parts.length === 2) return { name: "card", card: second };
  if (first === "cards" && second && third === "trade" && parts.length === 3)
    return { name: "ticket", card: second };
  if (first === "packs" && second && parts.length === 2) return { name: "pack", code: second };
  if (first === "packs" && second && third === "split" && parts.length === 3)
    return { name: "split-pack", code: second };
  if (first === "packs" && second && third === "pack-or-pump" && parts.length === 3)
    return { name: "pack-or-pump", code: second };
  if (first === "tokens" && parts.length === 1) return { name: "tokens" };
  if (first === "tokens" && second && parts.length === 2) return { name: "token", mint: second };
  if (first === "tokens" && second && third === "buy" && parts[3] && parts.length === 4)
    return { name: "token-buy", mint: second, code: parts[3] };
  if (first === "splits" && second && parts.length === 2) return { name: "split", split: second };
  if (first === "bets" && second && third && parts.length === 3 && /^\d{1,20}$/.test(third))
    return { name: "bet", card: second, loanNumber: BigInt(third) };
  return { name: "unknown" };
}
