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

  it("serve other countries and unknown visitors", () => {
    for (const country of ["KR", "BR", "DE", "XX", "T1", undefined]) {
      expect(countryVerdict({ network: "mainnet", country, pathname: "/cards" })).toEqual({
        kind: "serve",
        hide: [],
      });
    }
  });
});
