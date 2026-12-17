import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/tokens/TokenScreens", () => ({
  TokenFindScreen: () => null,
  TokensScreen: () => null,
}));

describe("the browser titles say the home's words", () => {
  it("the home's tab says Find a token, and the description leads with the home's line", async () => {
    const { metadata } = await import("../src/app/page");
    expect(metadata.title).toBe("Find a token · Kasor");
    expect(metadata.description).toMatch(/^Trading card Packs for token communities\. /);
  });

  it("the Tokens page's tab says Tokens", async () => {
    const { metadata } = await import("../src/app/tokens/page");
    expect(metadata.title).toBe("Tokens · Kasor");
  });

  it("a token page's tab names the token's Packs, by its ticker when it has no name", async () => {
    const { tokenPageTitle } = await import("../src/lib/brand");
    expect(tokenPageTitle({ name: "Bonk", symbol: "BONK" })).toBe("Bonk Packs · Kasor");
    expect(tokenPageTitle({ name: "", symbol: "BONK" })).toBe("BONK Packs · Kasor");
    expect(tokenPageTitle()).toBe("Token Packs · Kasor");
  });

  it("the installed app describes Kasor in the same line", async () => {
    const { default: manifest } = await import("../src/app/manifest");
    expect(manifest().description).toBe("Trading card Packs for token communities.");
  });
});
