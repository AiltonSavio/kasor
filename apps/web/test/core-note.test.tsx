import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreNote } from "../src/components/CoreNote";
import { coreVerdict } from "../src/lib/coreShare";

describe("the pack screen's line about Cards that cannot be borrowed against", () => {
  it("says 1 in N from the share", () => {
    expect(renderToStaticMarkup(<CoreNote share={0.96} />)).toContain(
      "About 1 in 25 pulls from this pack can be sold back but not borrowed against.",
    );
    expect(renderToStaticMarkup(<CoreNote share={0.9} />)).toContain("About 1 in 10 pulls");
  });
  it("says nothing at 100% or when the share is not known", () => {
    expect(renderToStaticMarkup(<CoreNote share={1} />)).toBe("");
    expect(renderToStaticMarkup(<CoreNote share={undefined} />)).toBe("");
  });

  it("is gone for a pack whose pulls are all Core or pNFT, and stays for a pack with compressed NFTs", () => {
    const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
    const allHeld = coreVerdict({ pulls: { supported: 50, unsupported: 0, unknown: 0 }, odds });
    expect(renderToStaticMarkup(<CoreNote share={allHeld.share} />)).toBe("");
    const someNot = coreVerdict({ pulls: { supported: 49, unsupported: 1, unknown: 0 }, odds });
    expect(renderToStaticMarkup(<CoreNote share={someNot.share} />)).toContain("About 1 in 50 pulls");
  });
});
