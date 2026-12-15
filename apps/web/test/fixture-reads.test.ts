import { expect, it } from "vitest";
import { screenFixtureAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import coins from "@/app/dev/screens/[name]/pack-or-pump-coins.json";
import { screens } from "../ui-baseline.json";
import home from "./fixtures/home/packs.json";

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
it("serves the recorded catalogue to the prediction ticket", () => {
  expect(screenFixtureAnswer("/dev/screens/pm-markets", "/api/packs")).toEqual({
    json: { packs: home.packs },
  });
});
it("answers the Pack detail comparison and its trending preload from the recorded board", () => {
  expect(screenFixtureAnswer("/dev/screens/pack-page", "/api/coins/trending")).toEqual({
    json: { coins: coins.trending },
  });
  expect(screenFixtureAnswer("/dev/screens/pack-page", "/api/pack-or-pump")).toMatchObject({
    json: { state: "loaded", packs: expect.any(Object) },
  });
});
it("does not change reads after leaving the fixtures", () => {
  for (const url of [ticker, "/api/packs", "/api/coins/trending", "/api/pack-or-pump"])
    expect(screenFixtureAnswer("/", url)).toBeUndefined();
});

it("also fixes the ticket's market and Card reads and the sold Card details", () => {
  const pm = "/dev/screens/pm-markets";
  const card = "/api/cards/HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V/data";
  expect(screenFixtureAnswer(pm, card)).toMatchObject({ json: { insuredValue: 60 } });
  expect(screenFixtureAnswer("/dev/screens/card-checkout-sold-quote", card)).toMatchObject({
    json: { insuredValue: 35 },
  });
  for (const pair of ["SOL-USD", "BTC-USD", "ETH-USD"]) {
    const url = `https://api.exchange.coinbase.com/products/${pair}`;
    const spot = screenFixtureAnswer(pm, `https://api.coinbase.com/v2/prices/${pair}/spot`);
    expect(spot).toMatchObject({ json: { data: { amount: expect.any(String) } } });
    expect(screenFixtureAnswer(pm, `${url}/stats`)).toMatchObject({ json: { last: expect.any(String) } });
    expect(screenFixtureAnswer(pm, `${url}/candles?granularity=300`)).toMatchObject({
      json: expect.any(Array),
    });
  }
});

it("supplies the same Bonk mark and ticker to the studio ribbon as the Pack", () => {
  for (const screen of ["studio-phone", "studio-laptop", "studio-sheet", "studio-catalogue"]) {
    expect(screenFixtureAnswer(`/dev/screens/${screen}`, ticker)).toMatchObject({
      json: { mint, symbol: "BONK", image: "/dev/token-logos/round.png", priceUsd: expect.any(Number) },
    });
  }
});
