/** The addresses of the app's screens. A reload or a pasted link opens the same screen. */
export const HOME = "/";
export const CARDS = "/cards";
export const TERMS = "/terms";
export const packPath = (code: string) => `/packs/${encodeURIComponent(code)}`;
export const cardPath = (card: string) => `/cards/${encodeURIComponent(card)}`;

export type Route =
  | { name: "home" }
  | { name: "pack"; code: string }
  | { name: "cards" }
  | { name: "card"; card: string }
  | { name: "terms" }
  | { name: "unknown" };

/** Which screen a path is. Trailing slashes and a query or hash do not matter. */
export function parseRoute(path: string): Route {
  const clean = (path.split(/[?#]/)[0] ?? "").replace(/\/+$/, "") || "/";
  const parts = clean.split("/").filter(Boolean).map(decodeURIComponent);
  const [first, second] = parts;
  if (parts.length === 0) return { name: "home" };
  if (first === "terms" && parts.length === 1) return { name: "terms" };
  if (first === "cards" && parts.length === 1) return { name: "cards" };
  if (first === "cards" && second && parts.length === 2) return { name: "card", card: second };
  if (first === "packs" && second && parts.length === 2) return { name: "pack", code: second };
  return { name: "unknown" };
}
