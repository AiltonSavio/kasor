import { describe, expect, it } from "vitest";
import { offeredOn } from "../src/lib/siteOffers";
import { riskGroups, type TermsNames } from "../src/lib/termsText";

const names: TermsNames = {
  product: "Kasor",
  operator: "Ana Example",
  email: "ana@example.com",
  venue: "Phoenix",
};
const tokenOnly = { lending: false, perps: false };
const all = (groups: ReturnType<typeof riskGroups>) =>
  groups.flatMap((g) => g.risks.map((r) => `${r.title}. ${r.text}`)).join("\n");

describe("Risks for token Packs", () => {
  const groups = riskGroups(names, tokenOnly);

  it("is one group of seven titled risks when nothing is lent", () => {
    expect(groups.map((g) => g.id)).toEqual(["packs"]);
    expect(groups[0]?.risks.map((r) => r.title)).toEqual([
      "The buyback is a promise",
      "Our vault partner can move or freeze a Card",
      "Most Cards are worth less than the Pack",
      "A refund for an unopened Pack is slow",
      "A token's price moves",
      "A swap can fail",
      "A creator's page can change",
    ]);
  });

  it("says what can go wrong in plain words, by role", () => {
    const text = all(groups);
    expect(text).toContain("Our vault partner, which holds the Cards, pays the buyback.");
    expect(text).toMatch(/The Card you pull can be worth much less than you paid/);
    expect(text).toMatch(/comes from our vault partner, not from Kasor, more than two hours after you paid/);
    expect(text).toMatch(/pause it, run short of money or refuse a Card/);
    expect(text).toMatch(/move, burn or freeze any Card it issued, including one in your wallet/);
    expect(text).toMatch(/spending up to 1% more of the token or receiving up to 1% less/);
    expect(text).toMatch(/the sale still stands and you keep its USDC/);
    expect(text).toMatch(/can change its Packs, its look and what it offers at any time/);
  });

  it("says nothing about Loans, the Pool or a trade", () => {
    expect(all(groups)).not.toMatch(/\b(loan|borrow|pool|deadline|phoenix|trade)\b/i);
  });
});

describe("Loan and trade risks follow what is offered", () => {
  it("add a Loans group when lending is on, and a trade group only with perps", () => {
    expect(riskGroups(names, { lending: true, perps: false }).map((g) => g.id)).toEqual(["packs", "loans"]);
    expect(riskGroups(names, { lending: true, perps: true }).map((g) => g.id)).toEqual([
      "packs",
      "loans",
      "trade",
    ]);
  });

  it("the site offers no Loan and no trade while it is token-first, on either network", () => {
    expect(riskGroups(names, offeredOn("devnet")).map((g) => g.id)).toEqual(["packs"]);
    expect(riskGroups(names, offeredOn("mainnet")).map((g) => g.id)).toEqual(["packs"]);
    expect(offeredOn("devnet", true)).toEqual({ lending: true, perps: false });
    expect(offeredOn("mainnet", true)).toEqual({ lending: true, perps: true });
  });

  it("the Loans group keeps the transfer-rule sentence the owner approved, by role", () => {
    const loans = riskGroups(names, { lending: true, perps: false }).find((g) => g.id === "loans");
    expect(loans?.risks.map((r) => r.text)).toContain(
      "Some Cards can only be moved under a transfer rule that the vault, or the company that publishes the rule, can change at any time. If a change stopped our program from moving your Card, you could not take it back, repay to get it back or give it up until the change was undone, and the dates of your Loan would not wait: once it is undone, a Card whose grace period has ended can become ours at once.",
    );
  });

  it("the trade group names the Venue through the name it is given", () => {
    const trade = all(riskGroups({ ...names, venue: "Venue Co" }, { lending: true, perps: true }));
    expect(trade).toContain("Venue Co's terms prohibit people in the United States");
    expect(trade).not.toContain("Phoenix");
  });
});
