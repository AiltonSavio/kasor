import { expect, it } from "vitest";
import { screenFixtureAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import { screens } from "../ui-baseline.json";

const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ticker = `/api/tokens/${mint}/ticker`;
it("answers the Bonk ticker on every token checkout fixture, including sold and kept Cards", () => {
  const paths = screens.filter(
    (s) => s.name.startsWith("card-checkout-") && s.name !== "card-checkout-choose-usdc",
  );
  expect(paths.length).toBeGreaterThanOrEqual(17);
  for (const { path } of paths) {
    expect(screenFixtureAnswer(path, ticker), path).toMatchObject({
      json: {
        mint,
        symbol: "BONK",
        name: "Bonk",
        image: "/dev/token-logos/orange.png",
        priceUsd: expect.any(Number),
      },
    });
  }
});
it("does not change reads after leaving the fixtures", () => {
  for (const url of [ticker, "/api/packs", "/api/coins/trending"])
    expect(screenFixtureAnswer("/", url)).toBeUndefined();
});

it("also fixes the sold Card details", () => {
  const card = "/api/cards/HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V/data";
  expect(screenFixtureAnswer("/dev/screens/card-checkout-sold-quote", card)).toMatchObject({
    json: { insuredValue: 35 },
  });
});

it("supplies the same Bonk mark and ticker to the studio ribbon as the Pack", () => {
  for (const screen of ["studio-phone", "studio-laptop", "studio-sheet", "studio-catalogue"]) {
    expect(screenFixtureAnswer(`/dev/screens/${screen}`, ticker)).toMatchObject({
      json: { mint, symbol: "BONK", image: "/dev/token-logos/round.png", priceUsd: expect.any(Number) },
    });
  }
});
