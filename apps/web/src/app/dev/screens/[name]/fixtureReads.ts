import type { FixtureAnswer } from "@/lib/homeFixture";
import { PM_NOW } from "@/lib/pm/fixtureMarkets";
import type { TokenTicker } from "@/lib/tokenTicker";
import home from "../../../../../test/fixtures/home/packs.json";
import board from "./pack-or-pump-board.json";
import coins from "./pack-or-pump-coins.json";

export const fixtureCardAddress = "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V";
const prices: Record<string, string> = { "SOL-USD": "150", "BTC-USD": "95000", "ETH-USD": "3200" };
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
  const { pathname, hostname } = new URL(url, "http://fixture");
  const ticket = screen.startsWith("pm-") || screen.startsWith("rip-");
  if (
    pathname === `/api/cards/${fixtureCardAddress}/data` &&
    (ticket || screen.startsWith("card-checkout-"))
  ) {
    return {
      json: {
        facts: [{ label: "Grade", value: "GEM MT 10", source: "Fixture" }],
        insuredValue: ticket ? 60 : 35,
      },
    };
  }
  if (ticket) {
    if (pathname === "/api/packs") return { json: { packs: home.packs } };
    const [, pair, read] = pathname.match(/\/([A-Z]+-USD)\/(spot|stats|candles)$/) ?? [];
    const amount = prices[pair];
    if (amount && hostname === "api.coinbase.com" && read === "spot") return { json: { data: { amount } } };
    if (amount && hostname === "api.exchange.coinbase.com") {
      if (read === "stats") return { json: { open: amount, last: amount } };
      if (read === "candles")
        return {
          json: [
            [PM_NOW - 300, amount, amount, amount, amount, 0],
            [PM_NOW, amount, amount, amount, amount, 0],
          ],
        };
    }
  }
  if (screen.startsWith("studio-") && pathname === `/api/tokens/${ticker.mint}/ticker`)
    return { json: { ...ticker, image: "/dev/token-logos/round.png" } };
  if (screen.startsWith("card-checkout-") && pathname === `/api/tokens/${ticker.mint}/ticker`)
    return { json: ticker };

  if (screen.startsWith("pack-page")) {
    if (pathname === "/api/coins/trending") return { json: { coins: coins.trending } };
    if (pathname === "/api/pack-or-pump") return { json: { ...board, state: "loaded" } };
    if (pathname === "/api/attest/capabilities") return { json: { borrowing: true } };
  }
}
