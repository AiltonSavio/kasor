import { describe, expect, it } from "vitest";
import { GUIDE_STEPS } from "../src/lib/guideSteps";
import { RISKS } from "../src/lib/risks";
import { MAINNET_RISKS, mainnetTerms, type TermsNames, termsIntro } from "../src/lib/termsText";

const names: TermsNames = {
  product: "Card Margin",
  operator: "Ana Example",
  email: "ana@example.com",
  vault: "Collector Crypt",
  venue: "Jupiter",
};

// Ailton, 2026-11-23, on a Risks line that said no lawyer had checked the forfeiture rule: it must never be said in
// public. Whether a lawyer has read anything is not a statement the app makes, anywhere a Player can read.
describe("nothing a Player can read says whether a lawyer has checked it", () => {
  const texts: Record<string, string> = {
    "the mainnet Terms": mainnetTerms(names)
      .flatMap((s) => [s.heading, ...s.paragraphs])
      .join("\n"),
    "the Terms page's intro lines": [...termsIntro(false), ...termsIntro(true)].join("\n"),
    "the mainnet Risks": MAINNET_RISKS(names).join("\n"),
    "the devnet risk statements": JSON.stringify(RISKS),
    "the first-time guide": JSON.stringify(GUIDE_STEPS),
  };
  for (const [where, text] of Object.entries(texts)) {
    it(`${where}`, () => {
      expect(text).not.toMatch(/lawyer|attorney|counsel|legal (advice|review)/i);
    });
  }
});
