import { describe, expect, it } from "vitest";
import { EMAIL_ON } from "../src/lib/emailOn";
import { predictionSteps, splitSteps } from "../src/lib/featureStories";
import { GUIDE_STEPS } from "../src/lib/guideSteps";
import { RISKS } from "../src/lib/risks";
import { MAINNET_RISKS, mainnetTerms, type TermsNames } from "../src/lib/termsText";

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

// Ailton, 2026-11-24: "we don't need to say we're not audited". The Terms, the Risks, the guide and the devnet risk statements
// never say that the program is unaudited. (Saying the app is not endorsed or audited by Collector Crypt or the venue is a
// different statement and stays.)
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

// The Terms were approved on 2026-11-24: no line says they are a draft or not yet read.
describe("nothing a Player can read calls the Terms a draft", () => {
  it("the mainnet Terms and Risks", () => {
    const all = [
      ...mainnetTerms(names).flatMap((s) => [s.heading, ...s.paragraphs]),
      ...MAINNET_RISKS(names),
    ].join("\n");
    expect(all).not.toMatch(/\bdraft\b|not yet read/i);
  });
});

// While the app takes no email, nothing a Player can read (the Terms, the Risks, the guide, the devnet risk statements)
// describes one. The operator's own contact address is not a collected email: it is taken out before the check.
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
