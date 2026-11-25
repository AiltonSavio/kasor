import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMAIL_ON } from "../src/lib/emailOn";
import { MAINNET_RISKS, mainnetTerms, type TermsNames, termsAvailable } from "../src/lib/termsText";

const names: TermsNames = {
  product: "Card Margin",
  operator: "Ana Example Silva",
  email: "ana@example.com",
  vault: "Collector Crypt",
  venue: "Jupiter",
};
const text = (n: TermsNames = names) =>
  mainnetTerms(n)
    .flatMap((s) => [s.heading, ...s.paragraphs])
    .join("\n");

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

describe("the mainnet Terms say what the ticket lists", () => {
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
  it("says the 1% Draw fee and the 2% Pack Fee in total, half at purchase and half if the Card is sold back", () => {
    expect(all).toContain("1%");
    expect(all).toMatch(/Pack Fee of 2% of the pack's price in total/);
    expect(all).toMatch(/half is taken when the pack is bought/);
    expect(all).toMatch(/only if its Card is sold back/);
    expect(all).toContain("$0.50 when you buy it, and another $0.50 if the Card is sold back");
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
  it("says who may not use it: the United States, and South Korea for prediction markets", () => {
    expect(all).toContain("United States");
    expect(all).toContain("South Korea");
  });
  it("says the venues' own terms apply, and that Loans are capped", () => {
    expect(all).toMatch(/Jupiter/);
    expect(all).toMatch(/Collector Crypt's own terms/);
    expect(all).toMatch(/\$200/);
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
  it("names the product and the vault company only through the names it is given, so one edit changes them", () => {
    const renamed = text({ ...names, product: "Pledge", vault: "The Vault Co" });
    expect(renamed).toContain("Pledge");
    expect(renamed).toContain("The Vault Co");
    expect(renamed).not.toContain("Collector Crypt");
    expect(renamed).not.toContain("Card Margin");
  });
});

describe("the mainnet Risks keep every statement of the spec's list", () => {
  const all = MAINNET_RISKS(names).join("\n");
  const phrases: [string, string][] = [
    ["buyback is a promise", "Collector Crypt's buyback is a promise"],
    ["move, burn or freeze", "move, burn or freeze any Card"],
    ["United States", "Jupiter's terms prohibit wallets in the United States"],
    ["becomes the operator's", "forfeiture: the Card becomes the operator's"],
    ["last hour", "the last hour: the Pool comes first"],
    ["custody account", "USDC sent to a Custody's receipt account is not a repayment"],
    ["freeze an account", "the USDC issuer can freeze an account"],
    ["only Collector Crypt's signature", "only Collector Crypt's signature ties a Card to Collector Crypt"],
    ["raise the Loan caps", "the admin can raise the caps"],
    ["trust our own service", "the Attestor is trusted for the end of the window"],
    ["no partnership", "no partnership with Collector Crypt"],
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

  it("carries the transfer-rule sentence the owner approved, with the vault company's name from the settings", () => {
    expect(MAINNET_RISKS(names)).toContain(
      "Some Cards can only be moved under a transfer rule that Collector Crypt, or the company that publishes the rule, can change at any time. If a change stopped our program from moving your Card, you could not take it back, repay to get it back or give it up until the change was undone, and the dates of your Loan would not wait: once it is undone, a Card whose grace period has ended can become ours at once.",
    );
  });

  it("does not say the program pins no collection without saying it does for Cards held under a transfer rule", () => {
    const line = MAINNET_RISKS(names).find((r) => r.includes("signature ties a Card")) ?? "";
    expect(line).toContain("held under a transfer rule");
    expect(line).toContain("Collector Crypt's verified collection");
    expect(line).not.toMatch(/The program pins no card collection:/);
  });
});

describe("the operator in the config file", () => {
  it("is Ailton, with the accents, and his contact email; the text is approved", async () => {
    const { OPERATOR_EMAIL, OPERATOR_NAME, TERMS_APPROVED, TERMS_AVAILABLE_NOW } = await import(
      "../src/lib/operator"
    );
    expect(OPERATOR_NAME).toBe("Ailton Sávio Sacramento Júnior");
    expect(OPERATOR_EMAIL).toBe("ailtossjr@gmail.com");
    expect(TERMS_APPROVED).toBe(true);
    expect(termsAvailable({ ...TERMS_AVAILABLE_NOW, network: "mainnet" })).toBe(true);
  });
});

describe("the Privacy section follows the email switch", () => {
  const privacy = (emailOn: boolean) =>
    (mainnetTerms(names, emailOn).find((s) => s.heading === "Privacy")?.paragraphs ?? []).join("\n");

  it("with the email off: the first sentence and the contact line, nothing about an email address", () => {
    const text = privacy(false);
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toMatch(/^Card Margin asks for no name and no account\./);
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
    expect(mainnetTerms(names)).toEqual(mainnetTerms(names, EMAIL_ON));
  });
});
