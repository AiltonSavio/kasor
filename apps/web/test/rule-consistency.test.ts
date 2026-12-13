import { describe, expect, it } from "vitest";
import { ruleSentence } from "../src/lib/becomesOurs";
import { DECLARED_LIMITS, SPEC_LIMITS } from "../src/lib/borrow";
import { NETWORKS } from "../src/lib/config";
import { GUIDE_STEPS } from "../src/lib/guideSteps";
import { formatUsdc } from "../src/lib/money";
import { mainnetTerms, riskGroups } from "../src/lib/termsText";

const names = {
  product: "Kasor",
  operator: "Operator",
  email: "hello@example.com",
  venue: "Phoenix",
};

describe("the rule after the Deadline is the same wherever a Player reads it", () => {
  const guide = GUIDE_STEPS.map((s) => `${s.line ?? ""} ${s.detail ?? ""}`).join(" ");
  const terms = mainnetTerms(names as never, { offered: { lending: true, perps: true } })
    .flatMap((s) => s.paragraphs)
    .join(" ");
  const risks = riskGroups(names as never, { lending: true, perps: true })
    .flatMap((g) => g.risks.map((r) => r.text))
    .join(" ");
  const ticket = ruleSentence({ sellsFor: "$51", receiveAfter: "$30.30", becomesOurs: 1_800_000_000n });

  it("names the vault not buying and the Player not repaying as the condition", () => {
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

describe("the Loan limits the copy states are the Config's", () => {
  const usd = (base: bigint) => formatUsdc(base).replace(/\.00$/, "");
  const terms = mainnetTerms(names as never, { offered: { lending: true, perps: true } })
    .flatMap((s) => s.paragraphs)
    .join(" ");

  it("the largest single Loan and the cap on all Loans, in the terms", () => {
    expect(terms).toContain(`A Loan is capped at ${usd(SPEC_LIMITS.maxLoan)}`);
    expect(terms).toContain(`all Loans together at ${usd(SPEC_LIMITS.maxOutstanding)}`);
  });

  it("the Terms take the share, fee and caps from the network's Config, as How it works does: 90%, 1%, $35, $100 on mainnet", () => {
    const launch = mainnetTerms(names as never, {
      offered: { lending: true, perps: true },
      emailOn: false,
      limits: NETWORKS.mainnet.limits,
    })
      .flatMap((s) => s.paragraphs)
      .join(" ");
    expect(launch).toContain("at most 90% of the buyback price");
    expect(launch).toContain("A fee of 1% of the amount you borrow");
    expect(launch).toContain("A Loan is capped at $35 and all Loans together at $100.");
    expect(launch).not.toContain("75%");
    expect(launch).not.toContain("$500");
  });

  it("How it works states the network's share and cap on a Loan", () => {
    const step = GUIDE_STEPS.find((s) => s.title.startsWith("Borrow up to"));
    expect(step?.title).toContain(`${DECLARED_LIMITS.maxDrawBps / 100}%`);
    expect(step?.line).toContain(`at most ${usd(DECLARED_LIMITS.maxLoan)} a Loan`);
  });
});
