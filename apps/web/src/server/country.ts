import { isBlocked } from "../lib/blockedPlaces";
import type { Hidden } from "../lib/hidden";

/** Set by our Worker for the server, from the visitor's country; the Worker drops any value a visitor sent. */
export const HIDE_HEADER = "x-kasor-hide";

/** Names no feature, so it holds whatever the app offers, and no country, so it holds for a region too. */
export const BLOCKED_SENTENCE = "Kasor is not available where you are.";

export type CountryVerdict = { kind: "serve"; hide: Hidden[] } | { kind: "refuse"; sentence: string };

/** Phoenix, where a perps trade is placed, bars Canada and the United Kingdom beside the United States (its terms, 2.2). */
const PERPS_NOT_OFFERED = ["CA", "GB"];

/**
 * The country blocks. They hold on mainnet only: the devnet sandbox moves no real money and is open to everyone.
 * `country` is Cloudflare's two-letter code for the visitor and `region` its region code; unknown, `XX` and Tor's `T1`
 * are served.
 */
export function countryVerdict(ask: {
  network: "devnet" | "mainnet";
  country: string | undefined;
  region?: string;
  pathname: string;
}): CountryVerdict {
  if (ask.network !== "mainnet") return { kind: "serve", hide: [] };
  if (isBlocked(ask.country, ask.region)) return { kind: "refuse", sentence: BLOCKED_SENTENCE };
  if (PERPS_NOT_OFFERED.includes(ask.country ?? "")) return { kind: "serve", hide: ["perps"] };
  return { kind: "serve", hide: [] };
}
