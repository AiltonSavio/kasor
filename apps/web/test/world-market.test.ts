import { describe, expect, it } from "vitest";
import { marketDisplay } from "../src/lib/pm/display";
import { type Market, marketQuote, sidePrice, yesPrice } from "../src/lib/pm/market";
import { isWorldAddress, subjectArt, worldAddress } from "../src/lib/pm/outside";

const NOW = 1_796_600_000;
const game: Market = {
  market: worldAddress("POLY-7415545-0"),
  creator: "world",
  mint: "",
  title: "Will the Lakers beat the Thunder?",
  start: NOW - 3600,
  end: NOW + 5 * 3600,
  last: NOW,
  liquidity: 0,
  yes: 0,
  no: 0,
  winner: 0,
  outside: {
    venue: "world",
    simulated: true,
    kind: "nba",
    marketId: "POLY-7415545-0",
    yesUsd: 490_000,
    noUsd: 520_000,
  },
};

describe("a World preview market (ticket 171)", () => {
  it("is priced by the outside market's prices, not by a pool, and does not drift with time", () => {
    expect(yesPrice(game, NOW)).toBeCloseTo(0.49);
    expect(yesPrice(game, NOW + 4 * 3600)).toBeCloseTo(0.49);
    expect(sidePrice(game, "yes", NOW)).toBeCloseTo(0.49);
    expect(sidePrice(game, "no", NOW)).toBeCloseTo(0.52);
  });

  it("quotes a simulated bet at the flat price with the sandbox's fee", () => {
    const quote = marketQuote(game, "yes", 10_000_000, NOW);
    expect(quote.price).toBeCloseTo(0.49);
    expect(quote.fee).toBeGreaterThan(0);
    expect(quote.fee).toBeLessThan(400_000);
    expect(quote.payout).toBeGreaterThan(10_000_000 / 0.49 - 1_000_000);
    expect(quote.payout).toBeLessThan(10_000_000 / 0.49);
  });

  it("refuses a bet under the smallest order and a market that has closed", () => {
    expect(() => marketQuote(game, "yes", 4_000_000, NOW)).toThrow();
    expect(() => marketQuote(game, "yes", 10_000_000, game.end)).toThrow();
  });

  it("is told apart by its address, and shows its subject, not a pack", () => {
    expect(isWorldAddress(game.market)).toBe(true);
    expect(isWorldAddress("DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh")).toBe(false);
    const shown = marketDisplay(game, NOW);
    expect(shown.short).toBe("Will the Lakers beat the Thunder?");
    expect(shown.category).toBe("world");
    expect(shown.art).toBe(subjectArt("nba"));
    expect(subjectArt("nba")).not.toBe(subjectArt("nfl"));
  });

  it("gives Kasor's own markets a picture of their own subject, never a pack's art", () => {
    const packs = marketDisplay(
      { market: "x", title: "Packs bought on 2026-12-06 UTC: more than 300?" },
      NOW,
    );
    const sales = marketDisplay({ market: "y", title: "Pack sales on 2026-12-06 UTC above $12000?" }, NOW);
    expect(packs.art).toBe("/markets/own-packs.webp");
    expect(sales.art).toBe("/markets/own-sales.webp");
  });
});
