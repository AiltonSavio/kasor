/** The addresses of the app's screens. A reload or a pasted link opens the same screen. */
export const HOME = "/";
export const CARDS = "/cards";
export const CHECK_WALLET = "/check-wallet";
export const TERMS = "/terms";
/** The Risks, a part of the Terms page. */
export const TERMS_RISKS_ID = "risks";
export const TERMS_RISKS = `${TERMS}#${TERMS_RISKS_ID}`;
/** A wallet's own bets on markets, with its own USDC and no Card or Loan. */
export const PREDICTIONS = "/predictions";
/** A market's own screen (ticket 99): its chance, its rule and Yes and No. A shared link opens it. */
export const marketPath = (market: string) => `${PREDICTIONS}/${encodeURIComponent(market)}`;
export const packPath = (code: string) => `/packs/${encodeURIComponent(code)}`;
export const cardPath = (card: string) => `/cards/${encodeURIComponent(card)}`;
/** Splitting a pack (ticket 77): its questions, their answers and prices, and how to pay. */
export const splitPackPath = (code: string) => `/packs/${encodeURIComponent(code)}/split`;
/** A Pack Split's own screen: the seats while it fills, then the Card. A shared link opens it. */
export const splitPath = (split: string) => `/splits/${encodeURIComponent(split)}`;
/** A bet's own screen: it is found by the Card and the Loan it was placed with, and outlives both. */
export const betPath = (bet: { card: string; loanNumber: bigint }) =>
  `/bets/${encodeURIComponent(bet.card)}/${bet.loanNumber}`;

export type Route =
  | { name: "home" }
  | { name: "pack"; code: string }
  | { name: "cards" }
  | { name: "card"; card: string }
  | { name: "ticket"; card: string }
  | { name: "bet"; card: string; loanNumber: bigint }
  | { name: "check-wallet" }
  | { name: "terms" }
  | { name: "split"; split: string }
  | { name: "split-pack"; code: string }
  | { name: "predictions" }
  | { name: "market"; market: string }
  | { name: "unknown" };

/** Which screen a path is. Trailing slashes and a query or hash do not matter. */
export function parseRoute(path: string): Route {
  const clean = (path.split(/[?#]/)[0] ?? "").replace(/\/+$/, "") || "/";
  const parts = clean.split("/").filter(Boolean).map(decodeURIComponent);
  const [first, second, third] = parts;
  if (parts.length === 0) return { name: "home" };
  if (clean === CHECK_WALLET) return { name: "check-wallet" };
  if (first === "terms" && parts.length === 1) return { name: "terms" };
  if (first === "predictions" && parts.length === 1) return { name: "predictions" };
  if (first === "predictions" && second && parts.length === 2) return { name: "market", market: second };
  if (first === "cards" && parts.length === 1) return { name: "cards" };
  if (first === "cards" && second && parts.length === 2) return { name: "card", card: second };
  if (first === "cards" && second && third === "trade" && parts.length === 3)
    return { name: "ticket", card: second };
  if (first === "packs" && second && parts.length === 2) return { name: "pack", code: second };
  if (first === "packs" && second && third === "split" && parts.length === 3)
    return { name: "split-pack", code: second };
  if (first === "splits" && second && parts.length === 2) return { name: "split", split: second };
  if (first === "bets" && second && third && parts.length === 3 && /^\d{1,20}$/.test(third))
    return { name: "bet", card: second, loanNumber: BigInt(third) };
  return { name: "unknown" };
}
