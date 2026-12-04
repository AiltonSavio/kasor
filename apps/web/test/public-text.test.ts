import { describe, expect, it } from "vitest";
import { EMAIL_ON } from "../src/lib/emailOn";
import { predictionSteps, splitSteps } from "../src/lib/featureStories";
import { GUIDE_STEPS } from "../src/lib/guideSteps";
import { RISKS } from "../src/lib/risks";
import { MAINNET_RISKS, mainnetTerms, type TermsNames } from "../src/lib/termsText";

const names: TermsNames = {
  product: "Kasor",
  operator: "Ana Example",
  email: "ana@example.com",
  vault: "Collector Crypt",
  venue: "Phoenix",
};

describe("nothing a Player can read says whether a lawyer has checked it", () => {
  const texts: Record<string, string> = {
    "the mainnet Terms": mainnetTerms(names)
      .flatMap((s) => [s.heading, ...s.paragraphs])
      .join("\n"),
    "the mainnet Risks": MAINNET_RISKS(names).join("\n"),
    "the devnet risk statements": JSON.stringify(RISKS),
    "the first-time guide": JSON.stringify(GUIDE_STEPS),
    "the Predictions story": JSON.stringify(predictionSteps()),
    "the Pack Split story": JSON.stringify(splitSteps()),
  };
  for (const [where, text] of Object.entries(texts)) {
    it(`${where}`, () => {
      expect(text).not.toMatch(/lawyer|attorney|counsel|legal (advice|review)/i);
    });
  }
});

describe("nothing a Player can read says the program is unaudited", () => {
  const texts: Record<string, string> = {
    "the mainnet Terms": mainnetTerms(names)
      .flatMap((s) => [s.heading, ...s.paragraphs])
      .join("\n"),
    "the mainnet Risks": MAINNET_RISKS(names).join("\n"),
    "the devnet risk statements": JSON.stringify(RISKS),
    "the first-time guide": JSON.stringify(GUIDE_STEPS),
    "the Predictions story": JSON.stringify(predictionSteps()),
    "the Pack Split story": JSON.stringify(splitSteps()),
  };
  for (const [where, text] of Object.entries(texts)) {
    it(`${where}`, () => {
      expect(text).not.toMatch(/unaudited|not audited|not been audited|no audit|without an audit/i);
    });
  }
});

describe("nothing a Player can read calls the Terms a draft", () => {
  it("the mainnet Terms and Risks", () => {
    const all = [
      ...mainnetTerms(names).flatMap((s) => [s.heading, ...s.paragraphs]),
      ...MAINNET_RISKS(names),
    ].join("\n");
    expect(all).not.toMatch(/\bdraft\b|not yet read/i);
  });
});

describe("nothing a Player can read describes an email the app does not take", () => {
  it.each(
    Object.entries({
      "the mainnet Terms": mainnetTerms(names)
        .flatMap((s) => [s.heading, ...s.paragraphs])
        .join("\n"),
      "the mainnet Risks": MAINNET_RISKS(names).join("\n"),
      "the devnet risk statements": JSON.stringify(RISKS),
      "the first-time guide": JSON.stringify(GUIDE_STEPS),
      "the Predictions story": JSON.stringify(predictionSteps()),
      "the Pack Split story": JSON.stringify(splitSteps()),
    }),
  )("%s", (_where, text) => {
    if (EMAIL_ON) return;
    expect(text.split(names.email).join("")).not.toMatch(/e-?mail/i);
  });
});
