import { describe, expect, it } from "vitest";
import {
  compactUsd,
  HOME_PAGE_TITLE,
  linkWords,
  pageTitle,
  tokenPageTitle,
  tokenWords,
} from "@/lib/linkPreview";

describe("page titles put the brand last", () => {
  it("names a page, then Kasor", () => {
    expect(pageTitle("Tokens")).toBe("Tokens | Kasor");
    expect(pageTitle("Your Cards")).toBe("Your Cards | Kasor");
  });

  it("gives the home one line that says what Kasor is", () => {
    expect(HOME_PAGE_TITLE).toBe("Kasor: rip graded card Packs with your token");
  });
});

describe("a market cap in a title", () => {
  it.each([
    [2_100_000_000, "$2.1B"],
    [170_400, "$170K"],
    [1_250_000, "$1.3M"],
    [950, "$950"],
    [12_000_000_000_000, "$12T"],
    [999_999, "$1M"],
  ])("reads %d as %s", (usd, words) => {
    expect(compactUsd(usd)).toBe(words);
  });
});

describe("a token page's title", () => {
  it("is the ticker and the market cap", () => {
    expect(tokenPageTitle({ symbol: "WIF", marketCapUsd: 2_100_000_000 })).toBe("WIF $2.1B | Kasor");
  });

  it("has no market cap when none is known", () => {
    expect(tokenPageTitle({ symbol: "WIF" })).toBe("WIF | Kasor");
  });

  it("takes the owner's page title in place of the ticker", () => {
    expect(tokenPageTitle({ symbol: "WIF", pageTitle: "Wif Club", marketCapUsd: 170_000 })).toBe(
      "Wif Club $170K | Kasor",
    );
  });

  it("says Token Packs before the token is read", () => {
    expect(tokenPageTitle(undefined)).toBe("Token Packs | Kasor");
  });
});

describe("a shared token link's words", () => {
  const wif = { symbol: "WIF", name: "dogwifhat", marketCapUsd: 2_100_000_000 };

  it("names the token when the link carries no Pack", () => {
    const words = linkWords({ token: wif });
    expect(words.title).toBe("WIF $2.1B | Kasor");
    expect(words.description).toBe("Rip graded card Packs with dogwifhat on Kasor.");
  });

  it("names the Pack and its price when the link's Pack is on the page", () => {
    const words = linkWords({ token: wif, pack: { name: "One Piece Fair Wind", price: 50 } });
    expect(words.title).toBe("One Piece Fair Wind $50 on WIF | Kasor");
    expect(words.description).toBe(
      "Rip One Piece Fair Wind, a $50 graded card Pack, with dogwifhat on Kasor.",
    );
  });

  it("names the owner's page where it names the token", () => {
    const words = linkWords({
      token: wif,
      pageTitle: "Wif Club",
      pack: { name: "One Piece Fair Wind", price: 50 },
    });
    expect(words.title).toBe("One Piece Fair Wind $50 on Wif Club | Kasor");
    expect(words.description).toContain("with Wif Club on Kasor");
  });

  it("keeps the ticker on a page whose owner set no title, and a token with no name", () => {
    expect(linkWords({ token: { symbol: "WIF" } }).description).toBe(
      "Rip graded card Packs with WIF on Kasor.",
    );
  });

  it("says something true about a token it could not read", () => {
    const words = linkWords({});
    expect(words.title).toBe("Token Packs | Kasor");
    expect(words.description).toBe("Rip graded card Packs with this token on Kasor.");
  });

  it("never uses the words a Player must not read, nor copies the Tokens list's description", () => {
    for (const words of [
      linkWords({ token: wif }),
      linkWords({ token: wif, pack: { name: "Pokémon Meadow", price: 25 } }),
      linkWords({}),
    ])
      expect(`${words.title} ${words.description}`).not.toMatch(
        /draw|simulated|collector crypt|Solana tokens on Kasor/i,
      );
  });
});

describe("a token's name in the words", () => {
  it("uses the ticker when the name is empty", () => {
    expect(tokenWords({ symbol: "BONK", name: "" })).toBe("BONK");
    expect(tokenWords({ symbol: "BONK", name: "Bonk" })).toBe("Bonk");
  });
});
