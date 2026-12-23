import type { Entrance } from "./entrance";
import type { Mode } from "./games/rooms";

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
export const packPath = (code: string) => `/packs/${encodeURIComponent(code)}`;
export const TOKENS = "/tokens";
export const LEADERBOARD = "/leaderboard";
/** One page of Kasor's list of tokens in one order: the first page of the default order is the list's own address. */
export function tokensPath(sort: "hot" | "new" | "volume", page: number) {
  const query = new URLSearchParams();
  if (sort !== "hot") query.set("sort", sort);
  if (page > 1) query.set("page", String(page));
  return query.size ? `${TOKENS}?${query}` : TOKENS;
}
/** The Tokens page showing only what the connected wallet holds. */
export const MY_TOKENS = `${TOKENS}?show=mine`;
/** A token's own address: its full mint, so a copied link names the same token whatever its ticker. */
export function mintPath(
  mint: string,
  pack?: string,
  ride:
    | { entrance?: Entrance; source?: "button"; session?: string; details?: boolean; ref?: string }
    | URLSearchParams = {},
) {
  const query = new URLSearchParams(ride instanceof URLSearchParams ? ride : undefined);
  if (pack) query.set("pack", pack);
  if (!(ride instanceof URLSearchParams)) {
    if (ride.entrance) query.set("entrance", ride.entrance);
    if (ride.source) query.set("source", ride.source);
    if (ride.session) query.set("session", ride.session);
    if (ride.details) query.set("details", "1");
    if (ride.ref) query.set("ref", ride.ref);
  }
  return `${TOKENS}/${encodeURIComponent(mint)}${query.size ? `?${query}` : ""}`;
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Whether the text is a Solana address: base58 for exactly 32 bytes. */
function isMint(text: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) return false;
  let value = 0n;
  for (const char of text) value = value * 58n + BigInt(BASE58.indexOf(char));
  let bytes = text.length - text.replace(/^1+/, "").length;
  for (; value > 0n; value >>= 8n) bytes++;
  return bytes === 32;
}

/** Only move one valid mint into the path: a permanent redirect must never pin a link the page would refuse. */
export function legacyMintPath(query: URLSearchParams) {
  const tokens = query.getAll("token");
  const mint = tokens[0];
  if (tokens.length !== 1 || !mint || !isMint(mint)) return;
  const rest = new URLSearchParams(query);
  rest.delete("token");
  return mintPath(mint, undefined, rest);
}
export const cardPath = (card: string) => `/cards/${encodeURIComponent(card)}`;
/** The Card's screen with the token checkout it was bought through, whose choices it offers. */
export const cardCheckoutPath = (card: string, session: string) =>
  `${cardPath(card)}?session=${encodeURIComponent(session)}`;
export const gamesPath = (mint: string, code: string) =>
  `${mintPath(mint)}/games?pack=${encodeURIComponent(code)}`;
export const roomPath = (mint: string, code: string, id?: string, mode: Mode = "room") =>
  `${mintPath(mint)}/games/room?pack=${encodeURIComponent(code)}${id ? `&id=${encodeURIComponent(id)}` : ""}${mode === "battle" ? "&mode=battle" : ""}`;
/** Where the two Players of a finished room play again. Only their wallets are offered its Seats. */
export const againPath = (mint: string, code: string, previous: string, mode?: Mode) =>
  `${roomPath(mint, code, undefined, mode)}&again=${encodeURIComponent(previous)}`;
/** A finished room anyone may look at, led by the Card of the Seat that shared it. */
export function resultPath(id: string, seat?: number, mode?: Mode) {
  const query = new URLSearchParams();
  if (seat !== undefined) query.set("seat", String(seat));
  if (mode === "battle") query.set("mode", mode);
  return `/games/results/${encodeURIComponent(id)}${query.size ? `?${query}` : ""}`;
}
export const splitPackPath = (code: string) => `/packs/${encodeURIComponent(code)}/split`;
/** `token`: the token of the page the viewer comes from, which they play for if they take a Seat there. */
export const splitPath = (split: string, token?: string) =>
  `/splits/${encodeURIComponent(split)}${token ? `?token=${encodeURIComponent(token)}` : ""}`;

export type Route =
  | { name: "home" }
  | { name: "token-page"; mint: string }
  | { name: "room"; mint: string }
  | { name: "game-result"; id: string }
  | { name: "leaderboard" }
  | { name: "games"; mint: string }
  | { name: "wallet-link"; mint: string }
  | { name: "cards" }
  | { name: "card"; card: string }
  | { name: "ticket"; card: string }
  | { name: "creator-pages" }
  | { name: "creator-studio" }
  | { name: "check-wallet" }
  | { name: "checkout" }
  | { name: "terms" }
  | { name: "developers" }
  | { name: "checkout-demo" }
  | { name: "split"; split: string }
  | { name: "split-pack"; code: string }
  | { name: "tokens" }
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
  if (first === "open" && second && parts.length === 2) return { name: "wallet-link", mint: second };
  if (clean === LEADERBOARD) return { name: "leaderboard" };
  if (clean === CREATOR_PAGES) return { name: "creator-pages" };
  if (clean === CREATOR_STUDIO) return { name: "creator-studio" };
  if (clean === CHECK_WALLET) return { name: "check-wallet" };
  if (clean === CHECKOUT) return { name: "checkout" };
  if (first === "terms" && parts.length === 1) return { name: "terms" };
  if (clean === DEVELOPERS_CHECKOUT) return { name: "developers" };
  if (clean === CHECKOUT_DEMO) return { name: "checkout-demo" };
  if (first === "cards" && parts.length === 1) return { name: "cards" };
  if (first === "cards" && second && parts.length === 2) return { name: "card", card: second };
  if (first === "cards" && second && third === "trade" && parts.length === 3)
    return { name: "ticket", card: second };
  if (first === "packs" && second && parts.length === 2) return { name: "home" };
  if (first === "packs" && second && third === "split" && parts.length === 3)
    return { name: "split-pack", code: second };
  if (first === "tokens" && parts.length === 1) return { name: "tokens" };
  if (first === "tokens" && second && parts.length === 2) return { name: "token-page", mint: second };
  if (first === "tokens" && second && third === "games" && parts[3] === "room" && parts.length === 4)
    return { name: "room", mint: second };
  if (first === "tokens" && second && third === "games" && parts.length === 3)
    return { name: "games", mint: second };
  if (first === "tokens" && second && third === "buy" && parts[3] && parts.length === 4)
    return { name: "token-buy", mint: second, code: parts[3] };
  if (first === "games" && second === "results" && third && parts.length === 3)
    return { name: "game-result", id: third };
  if (first === "splits" && second && parts.length === 2) return { name: "split", split: second };
  return { name: "unknown" };
}
