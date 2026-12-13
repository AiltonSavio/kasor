import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/tokens/TokenScreens", () => ({ TokenFindScreen: () => null }));

describe("the browser titles say the home's words", () => {
  it("the home's tab says Find a token, and the description leads with the home's line", async () => {
    const { metadata } = await import("../src/app/tokens/page");
    expect(metadata.title).toBe("Find a token · Kasor");
    expect(metadata.description).toMatch(/^Trading card Packs for token communities\. /);
  });

  it("a token page's tab says its headline: Packs for the token", async () => {
    const { tokenPageTitle } = await import("../src/lib/brand");
    expect(tokenPageTitle("BONK")).toBe("Packs for BONK · Kasor");
    expect(tokenPageTitle()).toBe("Packs for a token · Kasor");
  });

  it("the installed app describes Kasor in the same line", async () => {
    const { default: manifest } = await import("../src/app/manifest");
    expect(manifest().description).toBe("Trading card Packs for token communities.");
  });
});
