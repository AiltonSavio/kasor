import { describe, expect, it } from "vitest";
import { EMAIL_ON } from "../src/lib/emailOn";
import { predictionSteps, splitSteps, tokenSteps } from "../src/lib/featureStories";
import { GUIDE_STEPS, ripSteps } from "../src/lib/guideSteps";
import { mainnetTerms, riskGroups, type TermsNames } from "../src/lib/termsText";

const EVERY = { lending: true, perps: true };
const allRisks = (offered = EVERY) =>
  riskGroups(names, offered)
    .flatMap((g) => g.risks.map((r) => `${r.title}. ${r.text}`))
    .join("\n");
const names: TermsNames = {
  product: "Kasor",
  operator: "Ana Example",
  email: "ana@example.com",
  venue: "Phoenix",
};

describe("nothing a Player can read says whether a lawyer has checked it", () => {
  const texts: Record<string, string> = {
    "the mainnet Terms": mainnetTerms(names, { offered: EVERY })
      .flatMap((s) => [s.heading, ...s.paragraphs])
      .join("\n"),
    "the Risks with every feature on": allRisks(),
    "the token Pack Risks": allRisks({ lending: false, perps: false }),
    "the first-time guide": JSON.stringify(GUIDE_STEPS),
    "the Predictions story": JSON.stringify(predictionSteps()),
    "the Pack Split story": JSON.stringify(splitSteps()),
    "the token story": JSON.stringify(tokenSteps()),
    "the Rip story": JSON.stringify(ripSteps()),
  };
  for (const [where, text] of Object.entries(texts)) {
    it(`${where}`, () => {
      expect(text).not.toMatch(/lawyer|attorney|counsel|legal (advice|review)/i);
    });
  }
});

describe("nothing a Player can read says the program is unaudited", () => {
  const texts: Record<string, string> = {
    "the mainnet Terms": mainnetTerms(names, { offered: EVERY })
      .flatMap((s) => [s.heading, ...s.paragraphs])
      .join("\n"),
    "the Risks with every feature on": allRisks(),
    "the token Pack Risks": allRisks({ lending: false, perps: false }),
    "the first-time guide": JSON.stringify(GUIDE_STEPS),
    "the Predictions story": JSON.stringify(predictionSteps()),
    "the Pack Split story": JSON.stringify(splitSteps()),
    "the token story": JSON.stringify(tokenSteps()),
    "the Rip story": JSON.stringify(ripSteps()),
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
      ...mainnetTerms(names, { offered: EVERY }).flatMap((s) => [s.heading, ...s.paragraphs]),
      allRisks(),
    ].join("\n");
    expect(all).not.toMatch(/\bdraft\b|not yet read/i);
  });
});

describe("nothing a Player can read describes an email the app does not take", () => {
  it.each(
    Object.entries({
      "the mainnet Terms": mainnetTerms(names, { offered: EVERY })
        .flatMap((s) => [s.heading, ...s.paragraphs])
        .join("\n"),
      "the Risks with every feature on": allRisks(),
      "the token Pack Risks": allRisks({ lending: false, perps: false }),
      "the first-time guide": JSON.stringify(GUIDE_STEPS),
      "the Predictions story": JSON.stringify(predictionSteps()),
      "the Pack Split story": JSON.stringify(splitSteps()),
      "the token story": JSON.stringify(tokenSteps()),
      "the Rip story": JSON.stringify(ripSteps()),
    }),
  )("%s", (_where, text) => {
    if (EMAIL_ON) return;
    expect(text.split(names.email).join("")).not.toMatch(/e-?mail/i);
  });
});
