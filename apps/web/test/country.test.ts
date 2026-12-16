import { describe, expect, it } from "vitest";
import { BLOCKED_SENTENCE, countryVerdict } from "../src/server/country";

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
        sentence: BLOCKED_SENTENCE,
      });
    }
    expect(BLOCKED_SENTENCE).toBe("Kasor is not available where you are.");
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

  it("refuse every place Jupiter's terms bar on mainnet, as every token sale swaps through Jupiter", () => {
    const barred = [
      "US",
      "CN",
      "TW",
      "SG",
      "MM",
      "CI",
      "CU",
      "CD",
      "IR",
      "IQ",
      "LY",
      "ML",
      "NI",
      "KP",
      "SO",
      "SD",
      "SY",
      "YE",
      "ZW",
    ];
    for (const country of barred) {
      expect(countryVerdict({ network: "mainnet", country, pathname: "/" }), country).toEqual({
        kind: "refuse",
        sentence: BLOCKED_SENTENCE,
      });
      expect(countryVerdict({ network: "devnet", country, pathname: "/" }), country).toEqual({
        kind: "serve",
        hide: [],
      });
    }
  });

  it("refuse Crimea, Sevastopol, Donetsk and Luhansk by their region of Ukraine, and serve the rest of Ukraine", () => {
    for (const region of ["43", "40", "14", "09"]) {
      expect(countryVerdict({ network: "mainnet", country: "UA", region, pathname: "/" }), region).toEqual({
        kind: "refuse",
        sentence: BLOCKED_SENTENCE,
      });
    }
    for (const region of ["30", "46", undefined]) {
      expect(countryVerdict({ network: "mainnet", country: "UA", region, pathname: "/" }), region).toEqual({
        kind: "serve",
        hide: [],
      });
    }
    expect(countryVerdict({ network: "mainnet", country: "BR", region: "43", pathname: "/" })).toEqual({
      kind: "serve",
      hide: [],
    });
  });

  it("serve other countries and unknown visitors", () => {
    for (const country of ["KR", "BR", "DE", "RU", "XX", "T1", undefined]) {
      expect(countryVerdict({ network: "mainnet", country, pathname: "/cards" })).toEqual({
        kind: "serve",
        hide: [],
      });
    }
  });
});
