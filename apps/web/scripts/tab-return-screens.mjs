// @ts-check

import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { gamesPath, LEADERBOARD, mintPath, roomPath } from "../src/lib/routes.ts";

/**
 * Every Player screen `check-tab-return.mjs` comes back to, by its page file under `src/app`. `path` builds the address
 * from what the check set up: `mint` (a token with Packs), `code` (one of its Packs), `card` (the Card it ripped) and
 * `checkout` (that Card's screen with the checkout that ripped it, where the rip lands).
 */
/** @type {{page:string,name:string,path:(world:{mint:string,code:string,checkout:string})=>string}[]} */
export const TAB_RETURN_SCREENS = [
  { page: "page.tsx", name: "home", path: () => "/" },
  { page: "tokens/[mint]/page.tsx", name: "token page", path: (w) => mintPath(w.mint) },
  { page: "tokens/[mint]/games/page.tsx", name: "Games", path: (w) => gamesPath(w.mint, w.code) },
  {
    page: "tokens/[mint]/games/room/page.tsx",
    name: "Mystery Pack Rooms",
    path: (w) => roomPath(w.mint, w.code),
  },
  { page: "leaderboard/page.tsx", name: "Leaderboard", path: () => LEADERBOARD },
  { page: "packs/[code]/page.tsx", name: "a Pack's screen", path: (w) => `/packs/${w.code}` },
  { page: "cards/[card]/page.tsx", name: "Card", path: (w) => w.checkout },
  { page: "cards/page.tsx", name: "Your Cards", path: () => "/cards" },
  { page: "token-pack/preview/page.tsx", name: "creator entry", path: () => "/token-pack/preview" },
  { page: "token-pack/pages/page.tsx", name: "Your communities", path: () => "/token-pack/pages" },
  { page: "tokens/page.tsx", name: "Tokens", path: () => "/tokens" },
  {
    page: "packs/[code]/pack-or-pump/page.tsx",
    name: "Pack comparison redirect",
    path: (w) => `/packs/${w.code}/pack-or-pump`,
  },
  { page: "terms/page.tsx", name: "Terms", path: () => "/terms" },
];

/** Page files the check does not visit, each with the reason. A page in neither list fails the check. */
export const NOT_RETURNED_TO = {
  "games/results/[id]/page.tsx": "a finished room's result, which only a game between two Players makes",
  "open/[mint]/page.tsx": "a Wallet link only redirects or offers links, with no data to refresh on return",
  "bets/[card]/[loan]/page.tsx": "redirects to the Card that holds the Loan",
  "loan/[card]/page.tsx": "an open Loan; Borrow is off on the token path",
  "cards/[card]/trade/page.tsx":
    "the trade ticket of a Card that can borrow; Borrow is off on the token path",
  "packs/[code]/split/page.tsx": "Pack Split runs only on the server that holds its key",
  "splits/[address]/page.tsx": "Pack Split runs only on the server that holds its key",
  "predictions/[[...path]]/page.tsx": "redirects to Discovery",
  "token-pack/[id]/page.tsx": "a published creator page, which needs the creator's approval on the server",
  "checkout/page.tsx": "another app's window, opened by a registered app's session",
  "developers/checkout/page.tsx": "documentation, drawn from the server with no read",
  "developers/checkout/demo/page.tsx": "the pretend app, which needs its registered key",
  "check-wallet/page.tsx": "a form that reads only when asked",
  "tokens/[mint]/buy/[code]/page.tsx": "an old checkout address that only redirects to the token page",
};

/** Every page file under `appDir` but the fixtures under `dev/`, as paths relative to it. */
/** @param {string} appDir */
export function pagesOf(appDir) {
  /** @type {string[]} */
  const found = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (relative(appDir, path) !== "dev") walk(path);
      } else if (/^page\.(tsx|ts|jsx|js)$/.test(entry.name)) found.push(relative(appDir, path));
    }
  };
  walk(appDir);
  return found.sort();
}

/** Page files the lists do not name, and names in the lists with no page file. */
/** @param {string} appDir */
export function unlisted(appDir) {
  const pages = pagesOf(appDir);
  const listed = [...TAB_RETURN_SCREENS.map((s) => s.page), ...Object.keys(NOT_RETURNED_TO)];
  return {
    missing: pages.filter((page) => !listed.includes(page)),
    gone: listed.filter((page) => !pages.includes(page)),
  };
}
