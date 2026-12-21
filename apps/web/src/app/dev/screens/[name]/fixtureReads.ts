import type { FixtureAnswer } from "@/app/dev/fixtureFetch";
import type { Pack } from "@/lib/packs";
import { type Layout, layouts } from "@/lib/tokenPack/community";
import type { TokenTicker } from "@/lib/tokenTicker";
import home from "../../../../../test/fixtures/home/packs.json";
import { studioDesign } from "../../creator-fixtures";
import { fixtureAnswer } from "../../fixtureFetch";
import { myTokensAnswer } from "./my-tokens-answers";

export const fixtureCardAddress = "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V";
export const checkoutBonk = {
  mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  symbol: "BONK",
  name: "Bonk",
  image: "/dev/token-logos/orange.png",
};
export const checkoutWorth = { amount: "163412345678", decimals: 5 };
const ticker: TokenTicker = {
  ...checkoutBonk,
  priceUsd: (31 * 10 ** checkoutWorth.decimals) / Number(checkoutWorth.amount),
};

const LAYOUT_PACKS = [
  "pokemon_25",
  "onepiece_50",
  "eipokemon_100",
  "eibasketball_25",
  "pokemon_250",
  "eifootball_50",
];

/** Bonk's page published in `layout`, selling `packs` (six from $25 to $250 unless named) out of `catalogue`. */
export function tokenLayoutAnswer(
  layout: Layout,
  url: string,
  catalogue = home.packs as Pack[],
  packs = LAYOUT_PACKS,
): FixtureAnswer | undefined {
  const { pathname } = new URL(url, "http://fixture");
  if (pathname === `/api/tokens/${ticker.mint}`)
    return { json: { ...checkoutBonk, network: "mainnet", decimals: 5 } };
  if (pathname === "/api/checkout/pages")
    return {
      json: {
        ...studioDesign,
        live: true,
        draft: {
          ...studioDesign.draft,
          layout,
          arranged: true,
          social: "",
          packs,
        },
      },
    };
  return fixtureAnswer(url, catalogue);
}

export function screenFixtureAnswer(path: string, url: string): FixtureAnswer | undefined {
  if (!path.startsWith("/dev/screens/")) return;
  const screen = path.slice("/dev/screens/".length);
  const { pathname } = new URL(url, "http://fixture");
  const layout = layouts.find((value) => screen === `token-layout-${value.toLowerCase()}`);
  if (layout) return tokenLayoutAnswer(layout, url);
  if (screen.startsWith("my-tokens") && pathname === "/api/tokens/verdicts") return myTokensAnswer(screen);
  if (pathname === `/api/cards/${fixtureCardAddress}/data` && screen.startsWith("card-checkout-")) {
    return {
      json: {
        facts: [{ label: "Grade", value: "GEM MT 10", source: "Fixture" }],
        insuredValue: 35,
      },
    };
  }
  if (screen.startsWith("studio-") && pathname === `/api/tokens/${ticker.mint}/ticker`)
    return { json: { ...ticker, image: "/dev/token-logos/round.png" } };
  if (/^(card-checkout|token-shelf)-/.test(screen) && pathname === `/api/tokens/${ticker.mint}/ticker`)
    return { json: ticker };
}

export function gamesAnswer(
  state: string,
  layout: Layout | undefined,
  url: string,
): FixtureAnswer | undefined {
  const packs = ["eionepiece_25", "eionepiece_50", "onepiece_50"];
  if (state === "changed") packs.push("eionepiece_100", "eionepiece_250", "eionepiece_2500");
  const { pathname, searchParams } = new URL(url, "http://fixture");
  if (
    state === "failed" &&
    (pathname === `/api/tokens/${checkoutBonk.mint}` || pathname === "/api/checkout/pages")
  )
    return { status: 503, json: {} };
  if (pathname === "/api/rooms") return { json: { open: state === "room" } };
  if (state === "automatic" && pathname === "/api/checkout/pages") return { status: 404, json: {} };
  if (pathname === "/api/split/prices") {
    const offered = state !== "empty" && state !== "room" && searchParams.get("machine") === packs[0];
    return {
      json: {
        questions: offered
          ? [
              {
                id: "grade",
                title: "Grade?",
                answers: [
                  { label: "PSA 10", price: "12500000", odds: 0.5 },
                  { label: "Other", price: "12500000", odds: 0.5 },
                ],
              },
            ]
          : [],
      },
    };
  }
  if (pathname.startsWith("/api/packs/") && searchParams.get("view") === "pulls")
    return {
      json: {
        items: [1, 2, 3].map((n) => ({
          name: `One Piece ${n}`,
          address: `one-piece-${n}`,
          image: `/dev/games/one-piece-${n}.webp`,
        })),
      },
    };
  const catalog =
    state === "changed" ? (home.packs as Pack[]).filter((pack) => packs.includes(pack.code)) : undefined;
  return tokenLayoutAnswer(layout ?? "Default", url, catalog, packs);
}
