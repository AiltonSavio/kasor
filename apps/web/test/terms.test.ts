import { describe, expect, it } from "vitest";
import {
  MAINNET_RISKS,
  mainnetTerms,
  type TermsNames,
  termsAvailable,
  termsIntro,
} from "../src/lib/termsText";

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
    preview: false,
  };
  it("renders on mainnet when the name and email are set and the text is approved", () => {
    expect(termsAvailable({ network: "mainnet", ...ok })).toBe(true);
  });
  it("does not render on mainnet until the text is approved, as with an empty name", () => {
    expect(termsAvailable({ network: "mainnet", ...ok, approved: false })).toBe(false);
  });
  it("renders the draft on mainnet only in a build made on purpose to preview it", () => {
    expect(termsAvailable({ network: "mainnet", ...ok, approved: false, preview: true })).toBe(true);
    expect(
      termsAvailable({ network: "mainnet", ...ok, approved: false, preview: true, operatorName: "" }),
    ).toBe(false);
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
        preview: false,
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
        preview: false,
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
  it("says the venues' own terms apply, and that the program is unaudited and capped", () => {
    expect(all).toMatch(/Jupiter/);
    expect(all).toMatch(/Collector Crypt's own terms/);
    expect(all).toMatch(/not been audited/i);
    expect(all).toMatch(/\$200/);
    expect(all).toMatch(/\$1,000/);
  });
  it("has a privacy section: the optional email, why, and that it is deleted when the Loan closes", () => {
    expect(all).toMatch(/Privacy/);
    expect(all).toMatch(/optional/i);
    expect(all).toMatch(/deleted when the Loan closes/i);
    expect(all).toMatch(/marketing/i);
  });
  it("has none of the devnet lines", () => {
    expect(all).not.toMatch(/15-minute|simulated|sandbox|devnet/i);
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
    ["unaudited", "the program is unaudited"],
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
    expect(all).not.toMatch(/15-minute|simulated|sandbox|devnet/i);
  });
});

describe("the operator in the config file", () => {
  it("is Ailton, with the accents, and his contact email; the text is not approved yet", async () => {
    const { OPERATOR_EMAIL, OPERATOR_NAME, TERMS_APPROVED, TERMS_AVAILABLE_NOW } = await import(
      "../src/lib/operator"
    );
    expect(OPERATOR_NAME).toBe("Ailton Sávio Sacramento Júnior");
    expect(OPERATOR_EMAIL).toBe("ailtossjr@gmail.com");
    expect(termsAvailable({ ...TERMS_AVAILABLE_NOW, network: "mainnet" })).toBe(
      TERMS_APPROVED || TERMS_AVAILABLE_NOW.preview,
    );
  });
});

describe("the draft line on the Terms page", () => {
  it("is shown only while the text is not approved", () => {
    expect(termsIntro(false)).toEqual(["Draft: not yet read by the operator."]);
    expect(termsIntro(true)).toEqual([]);
  });
  it("is not approved today, so a mainnet build has no Terms page unless it is a preview build", async () => {
    const { TERMS_APPROVED } = await import("../src/lib/operator");
    expect(TERMS_APPROVED).toBe(false);
  });
});
