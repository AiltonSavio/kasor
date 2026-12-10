import { NETWORK } from "../lib/config";
import { type Hidden, hiddenFor } from "../lib/hidden";

/** Set by our Worker for the server, from the visitor's country; the Worker drops any value a visitor sent. */
export const HIDE_HEADER = "x-kasor-hide";

export const US_SENTENCE =
  "Kasor is not available in the United States, because borrowing against a Card and betting on prediction markets are not offered there.";

export type CountryVerdict =
  | { kind: "serve"; hide: Hidden[] }
  | { kind: "refuse"; sentence: string }
  | { kind: "redirect"; to: string };

/** Phoenix, where a perps trade is placed, bars Canada and the United Kingdom beside the United States (its terms, 2.2). */
const PERPS_NOT_OFFERED = ["CA", "GB"];

const isPredictionsScreen = (pathname: string) =>
  pathname === "/predictions" || pathname.startsWith("/predictions/");

/**
 * The country blocks. They hold on mainnet only: the devnet sandbox moves no real money and is open to everyone.
 * `country` is Cloudflare's two-letter code for the visitor; unknown, `XX` and Tor's `T1` are served.
 */
export function countryVerdict(ask: {
  network: "devnet" | "mainnet";
  country: string | undefined;
  pathname: string;
}): CountryVerdict {
  if (ask.network !== "mainnet") return { kind: "serve", hide: [] };
  if (ask.country === "US") return { kind: "refuse", sentence: US_SENTENCE };
  if (ask.country === "KR") {
    if (isPredictionsScreen(ask.pathname)) return { kind: "redirect", to: "/" };
    return { kind: "serve", hide: ["predictions"] };
  }
  if (PERPS_NOT_OFFERED.includes(ask.country ?? "")) return { kind: "serve", hide: ["perps"] };
  return { kind: "serve", hide: [] };
}

export const hiddenFrom = (request: Request) => hiddenFor(NETWORK, request.headers.get(HIDE_HEADER));
