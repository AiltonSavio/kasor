import { describe, expect, it } from "vitest";
import { ruleSentence } from "../src/lib/becomesOurs";
import { GUIDE_STEPS } from "../src/lib/guideSteps";
import { MAINNET_RISKS, mainnetTerms } from "../src/lib/termsText";

const names = {
  product: "Card Margin",
  operator: "Operator",
  email: "hello@example.com",
  vault: "Collector Crypt",
  venue: "Jupiter Perps",
};

describe("the rule after the Deadline is the same wherever a Player reads it", () => {
  // the story's short lines, and the whole rule behind step 6's (i)
  const guide = GUIDE_STEPS.map((s) => `${s.line ?? ""} ${s.detail ?? ""}`).join(" ");
  const terms = mainnetTerms(names as never)
    .flatMap((s) => s.paragraphs)
    .join(" ");
  const risks = MAINNET_RISKS(names as never).join(" ");
  const ticket = ruleSentence({ sellsFor: "$51", receiveAfter: "$30.30", becomesOurs: 1_800_000_000n });

  it("names Collector Crypt not buying and the Player not repaying as the condition", () => {
    for (const text of [guide, terms, risks, ticket]) {
      expect(text).toMatch(/does not buy/);
      expect(text).toMatch(/(do not|does not) repay|not repay/);
    }
  });

  it("gives the same two dates: seven days after the window's end, and ten days after the Draw at the earliest", () => {
    for (const text of [guide, terms, risks]) {
      expect(text).toMatch(/seven days/);
      expect(text).toMatch(/ten days/);
    }
  });

  it("says the Card becomes ours or the operator's, and the Player receives nothing more", () => {
    for (const text of [guide, terms, risks]) {
      expect(text).toMatch(/becomes (ours|the operator's)/);
      expect(text).toMatch(/nothing more/);
    }
    expect(ticket).toMatch(/the Card becomes ours on /);
  });
});
