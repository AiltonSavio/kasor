import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMAIL_ON } from "../src/lib/emailOn";
import { mainnetTerms, riskGroups, type TermsNames, termsAvailable } from "../src/lib/termsText";
import { PHYSICAL_CARD_GUIDE } from "../src/lib/vaultPartner";

const names: TermsNames = {
  product: "Kasor",
  operator: "Ana Example Silva",
  email: "ana@example.com",
  venue: "Phoenix",
};
const LENT = { lending: true, perps: true };
const text = (n: TermsNames = names, offered = LENT) =>
  mainnetTerms(n, { offered })
    .flatMap((s) => [s.heading, ...s.paragraphs])
    .join("\n");
const riskTexts = (offered = LENT) =>
  riskGroups(names, offered).flatMap((g) => g.risks.map((r) => `${r.title}. ${r.text}`));

describe("the mainnet Terms page exists only with an operator named and the text approved", () => {
  const ok = {
    operatorName: "Ana Example Silva",
    operatorEmail: "ana@example.com",
    approved: true,
  };
  it("renders on mainnet when the name and email are set and the text is approved", () => {
    expect(termsAvailable({ network: "mainnet", ...ok })).toBe(true);
  });
  it("does not render on mainnet until the text is approved, as with an empty name", () => {
    expect(termsAvailable({ network: "mainnet", ...ok, approved: false })).toBe(false);
  });
  it("does not render on mainnet while the name is empty", () => {
    expect(termsAvailable({ network: "mainnet", ...ok, operatorName: "" })).toBe(false);
    expect(termsAvailable({ network: "mainnet", ...ok, operatorName: "   " })).toBe(false);
  });
  it("does not render on mainnet while the email is empty or not an address", () => {
    expect(termsAvailable({ network: "mainnet", ...ok, operatorEmail: "" })).toBe(false);
    expect(termsAvailable({ network: "mainnet", ...ok, operatorEmail: "not an email" })).toBe(false);
  });
  it("does not render on mainnet while both are empty, the state today", () => {
    expect(
      termsAvailable({
        network: "mainnet",
        operatorName: "",
        operatorEmail: "",
        approved: true,
      }),
    ).toBe(false);
  });
  it("devnet keeps today's page whatever is set", () => {
    expect(
      termsAvailable({
        network: "devnet",
        operatorName: "",
        operatorEmail: "",
        approved: false,
      }),
    ).toBe(true);
  });
});

describe("the mainnet Terms with lending on say what the ticket lists", () => {
  const all = text();
  it("names the operator, as an individual, with the contact email, and says the app is independent", () => {
    expect(all).toContain("Ana Example Silva");
    expect(all).toContain("ana@example.com");
    expect(all).toMatch(/individual/i);
    expect(all).toMatch(/operated independently/i);
    expect(all).toMatch(/not endorsed/i);
  });
  it("defines the operator once, by full name, and calls them the operator afterwards", () => {
    expect(all).toContain('run by Ana Example Silva, an individual ("the operator")');
    expect(all).toMatch(/lender is Ana Example Silva/);
    expect(all.split("Ana Example Silva").length - 1).toBeLessThanOrEqual(3);
  });
  it("says the 1% Draw fee beside the 2% fee inside the Pack's price", () => {
    expect(all).toContain("A fee of 1% of the amount you borrow");
    expect(all).toContain(
      "The Pack Fee, the operator's share, is inside that price: a Pack's Cards are worth 98% of its price on average, and the other 2% is the fee.",
    );
    expect(all).not.toMatch(/paid again/);
  });
  it("states forfeiture: seven days after the window ends, ten days after the Draw, nothing more", () => {
    expect(all).toMatch(/seven days/i);
    expect(all).toMatch(/ten days/i);
    expect(all).toMatch(/becomes the operator's/);
    expect(all).toMatch(/nothing more/i);
  });
  it("states the last-hour rule", () => {
    expect(all).toMatch(/last hour/i);
  });
  it("says who may not use it: the United States", () => {
    expect(all).toContain("United States");
  });
  it("says the venues' own terms apply, and that Loans are capped", () => {
    expect(all).toMatch(/Phoenix/);
    expect(all).toMatch(/The vault's own terms/);
    expect(all).toMatch(/\$500/);
    expect(all).toMatch(/\$1,000/);
  });
  it("has a privacy section that says only what the app does: no name, no account, and the contact line", () => {
    expect(all).toMatch(/Privacy/);
    expect(all).toMatch(/asks for no name and no account/);
    expect(all).toMatch(/wallet address, which is public/);
    expect(all).toMatch(/Questions about your data: ana@example\.com/);
  });
  it("has none of the devnet lines", () => {
    expect(all).not.toMatch(/15-minute|simulated|sandbox|devnet|mainnet/i);
  });
  it("names the product only through the name it is given, and the vault only by its role", () => {
    const renamed = text({ ...names, product: "Pledge" });
    expect(renamed).toContain("Pledge");
    expect(renamed).not.toContain("Kasor");
    expect(renamed).toContain("our vault partner");
    expect(renamed).toContain("the vault");
    expect(renamed).toContain("Pledge is operated independently.");
  });
});

describe("the mainnet Terms while Kasor is token-first: no Loan, no trade", () => {
  const sections = mainnetTerms(names, { offered: { lending: false, perps: false } });
  const all = sections.flatMap((s) => [s.heading, ...s.paragraphs]).join("\n");

  it("has the token Pack sections and none of the Loan sections", () => {
    expect(sections.map((s) => s.heading)).toEqual([
      "Who runs this",
      "What a token Pack is",
      "What it costs",
      "If a Pack is not opened",
      "Who may not use it",
      "Other terms that apply",
      "Privacy",
    ]);
  });
  it("says nothing about borrowing, a Deadline, a pool or the Venue", () => {
    expect(all).not.toMatch(/\b(borrow|loan|deadline|pool|forfeit)\w*/i);
    expect(all).not.toContain("Phoenix");
  });
  it("says our vault partner, an independent company and not Kasor, holds the Cards and buys them back", () => {
    expect(all).toContain(
      'The Cards are held by our vault partner, an independent company that is not Kasor and not the operator ("the vault").',
    );
    expect(all).toMatch(/keeps the physical graded Card in its vault and pays the buyback/);
    expect(all).toContain("Kasor never holds a Card or your payment.");
  });
  it("links the one guide a holder needs to have the physical Card shipped", () => {
    const pack = sections.find((s) => s.heading === "What a token Pack is");
    expect(pack?.link).toEqual({ text: "How to have a Card shipped", href: PHYSICAL_CARD_GUIDE });
    expect(pack?.paragraphs.join(" ")).toMatch(/burns the token and ships the Card/);
  });
  it("says the Pack's average value is 98% of its price because the 2% fee is inside it, nothing on top", () => {
    expect(all).toContain("Nothing is added on top.");
    expect(all).toContain(
      "The Pack Fee, the operator's share, is inside that price: a Pack's Cards are worth 98% of its price on average, and the other 2% is the fee.",
    );
    expect(all).toContain("On a $25 Pack the Cards average $24.50 and the fee is $0.50.");
    expect(all).toContain(
      "The vault owes the operator half of the fee once the Pack is opened, and the other half only if its Card is sold back.",
    );
    expect(all).toMatch(
      /opened from a token's page that has an owner, half of what the operator is owed goes to that owner/,
    );
    expect(all).toContain("Selling a Card back adds no fee of ours: the sale pays the buyback price shown.");
    expect(all).not.toMatch(/another \$0\.50 if the Card is sold back/);
  });
  it("says how a paid Pack that is not opened is refunded, and what to do if that account was closed", () => {
    expect(all).toMatch(/keeps trying to open it for two hours/);
    expect(all).toContain(
      "the vault refunds the payment automatically: from 2 hours 10 minutes after the Pack was created, on its next hourly run, to the token account that paid.",
    );
    expect(all).toMatch(/If you closed that account, the refund is not automatic: write to ana@example\.com/);
  });
  it("names every place not served, as the block refuses them, and bars anyone on a sanctions list", () => {
    expect(all).toContain(
      "People in these places may not use Kasor, and the app is closed there: the United States, China, Taiwan, Singapore, Myanmar, Côte d'Ivoire, Cuba, the Democratic Republic of the Congo, Iran, Iraq, Libya, Mali, Nicaragua, North Korea, Somalia, Sudan, Syria, Yemen and Zimbabwe, and the Crimea, Sevastopol, Donetsk and Luhansk regions of Ukraine.",
    );
    expect(all).toContain(
      "Nor may anyone on a sanctions list, or anyone for whom using Kasor would break the law where they live.",
    );
  });
  it("says Kasor is operated independently and the vault neither endorses it nor answers for it", () => {
    expect(all).toContain("Kasor is operated independently.");
    expect(all).toContain(
      "It is not endorsed, audited or guaranteed by the vault or by any token's team, and neither is responsible for it.",
    );
    expect(all).toContain("The vault's own terms apply to the Pack, the Card, its buyback and its shipping");
  });
  it("is what the Terms say by default, as the site lends nothing", () => {
    expect(mainnetTerms(names)).toEqual(sections);
  });
});

describe("the Risks with lending and the trade on keep every statement of the spec's list", () => {
  const all = riskTexts().join("\n");
  const phrases: [string, string][] = [
    ["buyback is a promise", "the vault's buyback is a promise"],
    ["move, burn or freeze", "move, burn or freeze any Card"],
    ["United States", "Phoenix's terms prohibit people in the United States"],
    ["becomes the operator's", "forfeiture: the Card becomes the operator's"],
    ["last hour", "the last hour: the Pool comes first"],
    ["custody account", "USDC sent to a Custody's receipt account is not a repayment"],
    ["freeze an account", "the USDC issuer can freeze an account"],
    ["only the vault's signature", "only the vault's signature ties a Card to the vault"],
    ["raise the Loan caps", "the admin can raise the caps"],
    ["trust our own service", "the Attestor is trusted for the end of the window"],
    ["lose the whole amount", "a trade can lose the whole amount drawn"],
  ];
  for (const [needle, why] of phrases) {
    it(`states: ${why}`, () => {
      expect(all.toLowerCase()).toContain(needle.toLowerCase());
    });
  }
  it("has none of the devnet lines", () => {
    expect(all).not.toMatch(/15-minute|simulated|sandbox|devnet|mainnet/i);
  });

  it("carries the transfer-rule sentence the owner approved, the vault named by its role", () => {
    expect(riskTexts().join("\n")).toContain(
      "Some Cards can only be moved under a transfer rule that the vault, or the company that publishes the rule, can change at any time. If a change stopped our program from moving your Card, you could not take it back, repay to get it back or give it up until the change was undone, and the dates of your Loan would not wait: once it is undone, a Card whose grace period has ended can become ours at once.",
    );
  });

  it("does not say the program pins no collection without saying it does for Cards held under a transfer rule", () => {
    const line = riskTexts().find((r) => r.includes("signature ties a Card")) ?? "";
    expect(line).toContain("held under a transfer rule");
    expect(line).toContain("the vault's verified collection");
    expect(line).not.toMatch(/The program pins no card collection:/);
  });
});

describe("the operator in the config file", () => {
  it("is Ailton, with the accents, and Kasor's contact address; the text is approved", async () => {
    const { OPERATOR_EMAIL, OPERATOR_NAME, TERMS_APPROVED, TERMS_AVAILABLE_NOW } = await import(
      "../src/lib/operator"
    );
    expect(OPERATOR_NAME).toBe("Ailton Sávio Sacramento Júnior");
    expect(OPERATOR_EMAIL).toBe("hello@kasor.app");
    expect(TERMS_APPROVED).toBe(true);
    expect(termsAvailable({ ...TERMS_AVAILABLE_NOW, network: "mainnet" })).toBe(true);
  });
});

describe("the Privacy section follows the email switch", () => {
  const privacy = (emailOn: boolean) =>
    (
      mainnetTerms(names, { offered: LENT, emailOn }).find((s) => s.heading === "Privacy")?.paragraphs ?? []
    ).join("\n");

  it("with the email off: the first sentence and the contact line, nothing about an email address", () => {
    const text = privacy(false);
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toMatch(/^Kasor asks for no name and no account\./);
    expect(text).toMatch(/Questions about your data: ana@example\.com\.$/);
    expect(text.replace(names.email, "")).not.toMatch(/e-?mail/i);
  });

  it("with the email on: the paragraph on the optional email, what it is used for, and that it is deleted", () => {
    const text = privacy(true);
    expect(text).toMatch(/you may leave an email address/);
    expect(text).toMatch(/optional/i);
    expect(text).toMatch(/one message/);
    expect(text).toMatch(/deleted when the Loan closes/i);
    expect(text).toMatch(/marketing/i);
    expect(text).toMatch(/your browser does not store it/);
  });

  it("the Terms follow the same switch as the service: the two constants cannot disagree", () => {
    const source = readFileSync(new URL("../../service/src/env.ts", import.meta.url), "utf8");
    const service = /export const EMAIL_READY = (true|false);/.exec(source)?.[1];
    expect(service).toBeDefined();
    expect(EMAIL_ON).toBe(service === "true");
  });

  it("the Terms page text uses the switch by default", () => {
    expect(mainnetTerms(names, { offered: LENT })).toEqual(
      mainnetTerms(names, { offered: LENT, emailOn: EMAIL_ON }),
    );
  });

  it("says nothing about an email while nothing is lent, whatever the switch", () => {
    const off = (
      mainnetTerms(names, { offered: { lending: false, perps: false }, emailOn: true }).find(
        (s) => s.heading === "Privacy",
      )?.paragraphs ?? []
    ).join("\n");
    expect(off.replace(names.email, "")).not.toMatch(/e-?mail/i);
  });
});
