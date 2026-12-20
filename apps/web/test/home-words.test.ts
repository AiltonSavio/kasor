import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/tokens/TokenFindScreen", () => ({
  TokenFindScreen: () => null,
}));
vi.mock("@/components/tokens/TokenScreens", () => ({
  TokensScreen: () => null,
}));

describe("the browser titles say the home's words", () => {
  it("the home's tab says what Kasor is, and the description leads with the home's line", async () => {
    const { metadata } = await import("../src/app/page");
    expect(metadata.title).toBe("Kasor: Card Packs for every token community");
    expect(metadata.description).toMatch(/^Trading card Packs for token communities\. /);
  });

  it("the Tokens page's tab says Tokens", async () => {
    const { metadata } = await import("../src/app/tokens/page");
    expect(metadata.title).toBe("Tokens | Kasor");
  });

  it("the installed app describes Kasor in the same line", async () => {
    const { default: manifest } = await import("../src/app/manifest");
    expect(manifest().description).toBe("Trading card Packs for token communities.");
  });
});
