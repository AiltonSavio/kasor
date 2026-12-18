import type { FixtureAnswer } from "@/app/dev/fixtureFetch";
import { isMyTokensFixture, myTokensAnswer } from "@/app/dev/my-tokens-answers";
import type { TokenTicker } from "@/lib/tokenTicker";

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

export function screenFixtureAnswer(path: string, url: string): FixtureAnswer | undefined {
  if (!path.startsWith("/dev/screens/")) return;
  const screen = path.slice("/dev/screens/".length);
  const { pathname } = new URL(url, "http://fixture");
  if (isMyTokensFixture(screen) && pathname === "/api/tokens/verdicts") return myTokensAnswer(screen);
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
  if (screen.startsWith("card-checkout-") && pathname === `/api/tokens/${ticker.mint}/ticker`)
    return { json: ticker };
}
