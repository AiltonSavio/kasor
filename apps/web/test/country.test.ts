import { describe, expect, it } from "vitest";
import { countryVerdict, US_SENTENCE } from "../src/server/country";

describe("the country blocks", () => {
  it("refuse a United States visitor the whole mainnet app, with one sentence that names no feature", () => {
    for (const pathname of [
      "/",
      "/cards",
      "/api/attest",
      "/api/packs",
      "/_next/static/chunks/app.js",
      "/sw.js",
    ]) {
      expect(countryVerdict({ network: "mainnet", country: "US", pathname })).toEqual({
        kind: "refuse",
        sentence: US_SENTENCE,
      });
    }
    expect(US_SENTENCE).toBe("Kasor is not available in your country.");
  });

  it("serve a United States visitor the devnet sandbox", () => {
    expect(countryVerdict({ network: "devnet", country: "US", pathname: "/" })).toEqual({
      kind: "serve",
      hide: [],
    });
  });

  it("hide the prediction market choice from a South Korea visitor on mainnet", () => {
    expect(countryVerdict({ network: "mainnet", country: "KR", pathname: "/" })).toEqual({
      kind: "serve",
      hide: ["predictions"],
    });
    expect(countryVerdict({ network: "mainnet", country: "KR", pathname: "/api/attest" })).toEqual({
      kind: "serve",
      hide: ["predictions"],
    });
  });

  it("send a South Korea visitor who asks for a Predictions screen to the first screen", () => {
    for (const pathname of ["/predictions", "/predictions/7xKX"]) {
      expect(countryVerdict({ network: "mainnet", country: "KR", pathname })).toEqual({
        kind: "redirect",
        to: "/",
      });
    }
    expect(countryVerdict({ network: "mainnet", country: "KR", pathname: "/predictions-x" }).kind).toBe(
      "serve",
    );
  });

  it("hide the perps trade from a Canada or United Kingdom visitor on mainnet, and nothing else", () => {
    for (const country of ["CA", "GB"]) {
      for (const pathname of ["/", "/predictions", "/cards", "/api/attest"]) {
        expect(countryVerdict({ network: "mainnet", country, pathname })).toEqual({
          kind: "serve",
          hide: ["perps"],
        });
      }
      expect(countryVerdict({ network: "devnet", country, pathname: "/" })).toEqual({
        kind: "serve",
        hide: [],
      });
    }
  });

  it("leave South Korea's sandbox, every other country and an unknown country alone", () => {
    expect(countryVerdict({ network: "devnet", country: "KR", pathname: "/predictions" })).toEqual({
      kind: "serve",
      hide: [],
    });
    for (const country of ["BR", "DE", "XX", "T1", undefined]) {
      expect(countryVerdict({ network: "mainnet", country, pathname: "/predictions" })).toEqual({
        kind: "serve",
        hide: [],
      });
    }
  });
});
