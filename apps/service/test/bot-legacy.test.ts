// The Settle Bot for a legacy NFT Loan (standard 2): the same rules as for a pNFT (Settle first, a Quote must be valid to count
// as under the debt, nothing is forfeited while a Settle's outcome is unknown), with the legacy instructions, no rule set, and
// no dependence on LEGACY_NFT_ENABLED: that switch stops new Draws only, and the Bot is never told it.
import {
  FORFEIT_LEGACY_DISCRIMINATOR,
  findPnftMetadataAddress,
  forfeitStart,
  SETTLE_LEGACY_DISCRIMINATOR,
  SETTLE_PNFT_DISCRIMINATOR,
} from "@card-margin/sdk";
import { type Address, address, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { QuoteOutcome } from "../src/cc";
import { Harness, T0 } from "./bot-harness";
import { LEGACY_METADATA, LEGACY_MINT } from "./legacy-fixtures";
import { REAL_QUOTE, TREASURY_WALLET } from "./support";

const BIG = { discoveryIntervalSecs: 100_000_000 };
const STRANGER = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
const OTHER_RENT = address("HZ5diKa4mpoTfoWvCqZcvs2bcx396VcDt7Agf62u66DV");
const START = Number(forfeitStart(BigInt(T0 + 3_600), BigInt(T0 - 900)));
const SEND = START + 45;

/** A Quote of Collector Crypt's shape; `null` for one that does not say what kind of Card it is for. */
const quoteAt = (price: string, standard: string | null = "nft"): QuoteOutcome => {
  const { standard: _own, ...rest } = REAL_QUOTE as typeof REAL_QUOTE & { standard?: string };
  return {
    kind: "quote",
    quote: { ...rest, price, ...(standard === null ? {} : { standard }) } as never,
  };
};
const noCover = quoteAt("20199999");

const startsWith = (data: Uint8Array | undefined, prefix: ArrayLike<number>) =>
  !!data && Array.from(prefix).every((b, i) => data[i] === b);
const addresses = (instruction: Instruction | undefined) =>
  (instruction?.accounts ?? []).map((a) => a.address as Address);
const raised = (h: Harness) => h.alerts.map((a) => a.event).filter((e) => e !== "unsettled-at-window-end");

async function discovered(loan = {}, settings = {}) {
  const h = await Harness.createLegacy(loan, { ...BIG, ...settings });
  await h.bot.tick();
  return h;
}

describe("a legacy NFT Loan at its Deadline", () => {
  it("is discovered with its standard, and settled with settle_legacy by the Bot as caller and payer, with our table", async () => {
    const h = await discovered();
    expect(h.events("loan-discovered")[0]?.fields).toMatchObject({ card: LEGACY_MINT, standard: 2 });
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.standard, "sent with the pNFT lookup table's standard").toBe(2);
    const settle = h.sent[0]?.instructions.at(-1);
    expect(startsWith(settle?.data as Uint8Array, SETTLE_LEGACY_DISCRIMINATOR)).toBe(true);
    const names = addresses(settle);
    expect(names[0]).toBe(h.signer.address);
    expect(names[1]).toBe(h.signer.address);
    expect(names).toContain(h.rentDestination);
    expect(h.events("loan-settled")[0]?.fields).toMatchObject({ card: LEGACY_MINT, price: "28050000" });
    expect(h.events("quote-invalid")).toEqual([]);
    expect(h.alerts).toEqual([]);
  });

  it("is not settled before the Deadline", async () => {
    const h = await discovered();
    h.at(601);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
  });

  it("reads the rent destination from the policy at every sale", async () => {
    const h = await discovered();
    h.sendResult = (n) =>
      n === 1 ? { ok: false, error: "boom", programError: "SettleFailed" } : { ok: true, signature: "S" };
    h.at(603);
    await h.bot.tick();
    expect(addresses(h.sent[0]?.instructions.at(-1))).toContain(h.rentDestination);
    h.rentDestination = OTHER_RENT;
    h.at(700);
    await h.bot.tick();
    const second = addresses(h.sent[1]?.instructions.at(-1));
    expect(second).toContain(OTHER_RENT);
    expect(second).not.toContain("8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR");
  });

  it("settles whatever the operator's LEGACY_NFT_ENABLED says, because the Bot is never told it: that switch stops new Draws only", async () => {
    const h = await discovered();
    h.at(603);
    await h.bot.tick();
    expect(startsWith(h.sent[0]?.instructions.at(-1)?.data as Uint8Array, SETTLE_LEGACY_DISCRIMINATOR)).toBe(
      true,
    );
  });

  it("settles from the recovery time at a price under the Floor that still covers the debt", async () => {
    const h = await discovered({}, {});
    h.quote = () => quoteAt("27000000");
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    h.at(3_001);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });

  it("settles when the Quote says nothing of its kind or `nft`, and tells a person once when it names another", async () => {
    for (const [standard, told] of [
      ["nft", 0],
      [null, 0],
      ["pnft", 1],
      ["core", 1],
    ] as const) {
      const h = await discovered();
      h.quote = () => quoteAt("28050000", standard);
      h.at(603);
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
      expect(h.alerts.filter((a) => a.event === "quote-standard-unexpected")).toHaveLength(told);
    }
  });

  it("does not use a Settle of the pNFT kind", async () => {
    const h = await discovered();
    h.at(603);
    await h.bot.tick();
    expect(startsWith(h.sent[0]?.instructions.at(-1)?.data as Uint8Array, SETTLE_PNFT_DISCRIMINATOR)).toBe(
      false,
    );
  });
});

describe("forfeiting a legacy NFT Loan", () => {
  it("sends forfeit_legacy after the forfeiture time when a valid Quote is under the debt, with the Bot as caller and the Treasury as owner", async () => {
    const h = await discovered();
    h.quote = () => noCover;
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    h.now = SEND - 1;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.standard).toBe(2);
    const forfeit = h.sent[0]?.instructions.at(-1);
    expect(startsWith(forfeit?.data as Uint8Array, FORFEIT_LEGACY_DISCRIMINATOR)).toBe(true);
    const names = addresses(forfeit);
    expect(names[0]).toBe(h.signer.address);
    expect(names).toContain(TREASURY_WALLET);
    expect(raised(h)).toEqual(["forfeit-sent"]);
  });

  it("settles instead when the Quote covers the debt, even at the forfeiture time", async () => {
    const h = await discovered();
    h.now = SEND + 10;
    await h.bot.tick();
    expect(startsWith(h.sent[0]?.instructions.at(-1)?.data as Uint8Array, SETTLE_LEGACY_DISCRIMINATOR)).toBe(
      true,
    );
    expect(raised(h)).toEqual([]);
  });

  it("does not forfeit for a Quote it could not validate, nor while Collector Crypt gives no clear answer", async () => {
    const h = await discovered();
    h.quote = () =>
      ({ kind: "unavailable", cause: "rate-limited", status: 429, detail: "slow down" }) as never;
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(raised(h)).toEqual(["forfeit-held-unknown-quote"]);
  });

  it("alerts a transaction that does not fit, and does not forfeit for it", async () => {
    const h = await discovered();
    h.sendResult = () => ({ ok: false, error: "1,290 bytes", programError: "transaction-too-large" });
    h.at(603);
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "transaction-too-large")).toHaveLength(1);
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.alerts.map((a) => a.event)).not.toContain("forfeit-sent");
    expect(h.alerts.map((a) => a.event)).toContain("forfeit-held-covering-quote");
  });
});

describe("a legacy NFT Loan the Bot cannot act on", () => {
  it("alerts once when it was given no lookup table of its own, and still forfeits for a valid Quote under the debt (the forfeiture fits without the table)", async () => {
    const h = await Harness.createLegacy({}, BIG);
    h.pnftTable = false;
    h.bot = h.build(BIG);
    h.quote = () => noCover;
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(startsWith(h.sent[0]?.instructions.at(-1)?.data as Uint8Array, FORFEIT_LEGACY_DISCRIMINATOR)).toBe(
      true,
    );
    const told = h.alerts.filter((a) => a.event === "pnft-not-configured");
    expect(told).toHaveLength(1);
    expect(told[0]?.text).toContain("legacy NFT");
  });

  it("with no lookup table of its own, does not forfeit while a Quote covers the debt and the Settle does not fit", async () => {
    const h = await Harness.createLegacy({}, BIG);
    h.pnftTable = false;
    h.bot = h.build(BIG);
    h.sendResult = () => ({ ok: false, error: "1,310 bytes", programError: "transaction-too-large" });
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    h.now = SEND + 10;
    await h.bot.tick();
    const kinds = h.sent.map((t) => t.instructions.at(-1)?.data as Uint8Array);
    expect(kinds.every((d) => startsWith(d, SETTLE_LEGACY_DISCRIMINATOR))).toBe(true);
    expect(raised(h)).toContain("forfeit-held-covering-quote");
    expect(raised(h)).not.toContain("forfeit-sent");
    expect(h.alerts.filter((a) => a.event === "pnft-not-configured")).toHaveLength(1);
  });

  it("alerts a Metadata that is missing or not Token Metadata's, and sends nothing", async () => {
    const missing = await discovered();
    missing.accounts.clear();
    missing.at(603);
    await missing.bot.tick();
    expect(missing.sent).toEqual([]);
    expect(missing.alerts.filter((a) => a.event === "card-unreadable")).toHaveLength(1);
    const foreign = await discovered();
    foreign.accounts.set(await findPnftMetadataAddress(LEGACY_MINT), { ...LEGACY_METADATA, owner: STRANGER });
    foreign.at(603);
    await foreign.bot.tick();
    expect(foreign.sent).toEqual([]);
    expect(foreign.alerts.filter((a) => a.event === "card-unreadable")).toHaveLength(1);
  });

  it("alerts a policy that cannot be read, sends nothing, and does not forfeit for it", async () => {
    const h = await discovered();
    h.policyMissing = true;
    h.at(603);
    await h.bot.tick();
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.alerts.filter((a) => a.event === "settle-failed")[0]?.text).toContain("policy");
    expect(h.alerts.map((a) => a.event)).not.toContain("forfeit-sent");
  });
});

describe("a legacy Card whose token account is frozen in Custody", () => {
  const frozen = { ok: false, error: "frozen", programError: "LegacyCardFrozen" } as const;

  it("raises its own alert at a Settle refused with LegacyCardFrozen, once, and does not retry at the backoff or forfeit", async () => {
    const h = await discovered();
    h.sendResult = () => frozen;
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    const told = h.alerts.filter((a) => a.event === "legacy-card-frozen");
    expect(told).toHaveLength(1);
    expect(told[0]?.text).toContain("frozen in Custody");
    expect(told[0]?.text).toContain("Token Metadata may have changed");
    expect(told[0]?.text).toContain("a person must look");
    // the usual retry backoff (15 to 300 seconds) passes: nothing more is sent
    for (const later of [650, 800, 1_500]) {
      h.at(later);
      await h.bot.tick();
    }
    expect(h.sent).toHaveLength(1);
    // the forfeiture time passes, far more than an hour later: the Settle is tried again, and never a forfeiture
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toHaveLength(2);
    for (const sent of h.sent)
      expect(startsWith(sent.instructions.at(-1)?.data as Uint8Array, SETTLE_LEGACY_DISCRIMINATOR)).toBe(
        true,
      );
    expect(h.alerts.filter((a) => a.event === "legacy-card-frozen")).toHaveLength(1);
    expect(h.alerts.map((a) => a.event)).not.toContain("forfeit-sent");
    expect(h.loans.size).toBe(1);
  });

  it("looks again after an hour, and settles if the Card has been thawed", async () => {
    const h = await discovered();
    let calls = 0;
    h.sendResult = () => (++calls === 1 ? frozen : { ok: true, signature: "S" });
    h.at(603);
    await h.bot.tick();
    h.at(603 + 3_601);
    await h.bot.tick();
    expect(h.sent).toHaveLength(2);
    expect(h.loans.size).toBe(0);
  });

  it("raises the same alert when a forfeiture is refused with LegacyCardFrozen", async () => {
    const h = await discovered();
    h.quote = () => noCover;
    h.sendResult = () => frozen;
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.alerts.filter((a) => a.event === "legacy-card-frozen")).toHaveLength(1);
    expect(h.alerts.map((a) => a.event)).not.toContain("forfeit-failed");
  });
});

describe("the cc_buyback program it was tested against, for a legacy NFT", () => {
  const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4]);
  const CHANGED = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 9, 9, 9, 9]);

  it("sends the legacy Settle as usual while the deployed program is the tested one, and says nothing", async () => {
    const h = await Harness.createLegacy({}, BIG);
    h.installCcBuyback(ELF, ELF, BIG);
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.notices).toEqual([]);
  });

  it("stops the legacy work when it differs: nothing sent, not even a forfeiture, a person told once for the program and once for the Loan", async () => {
    const h = await Harness.createLegacy({}, BIG);
    h.installCcBuyback(CHANGED, ELF, BIG);
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    h.quote = () => quoteAt("1000");
    h.now = SEND + 10;
    await h.bot.tick();
    h.now = SEND + 4_000;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.notices.map((n) => n.event)).toEqual(["cc-buyback-changed"]);
    const told = h.alerts.filter((a) => a.event === "cc-buyback-changed");
    expect(told).toHaveLength(1);
    expect(told[0]?.text).toContain("legacy NFT");
    expect(h.alerts.filter((a) => a.event === "forfeit-sent")).toEqual([]);
  });

  it("starts again when the program is back to the tested one", async () => {
    const h = await Harness.createLegacy({}, { discoveryIntervalSecs: 10 });
    h.installCcBuyback(CHANGED, ELF, { discoveryIntervalSecs: 10 });
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    h.installCcBuyback(ELF, ELF, { discoveryIntervalSecs: 10 });
    h.now += 1_000;
    await h.bot.tick();
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });
});

describe("a covering Quote whose memo a legacy Settle would refuse", () => {
  const withMemo = (memo: string): QuoteOutcome => {
    const outcome = quoteAt("28050000");
    if (outcome.kind !== "quote") throw new Error("no quote");
    return { kind: "quote", quote: { ...outcome.quote, memo } as never };
  };

  it("is an alert of its own, sends nothing, and is never a reason to forfeit, counting bytes and not characters", async () => {
    for (const memo of ["m".repeat(101), "é".repeat(51)]) {
      const h = await discovered();
      h.rawQuotes = true;
      h.quote = () => withMemo(memo);
      h.at(603);
      await h.bot.tick();
      h.now = SEND + 10;
      await h.bot.tick();
      expect(h.sent).toEqual([]);
      expect(h.alerts.filter((a) => a.event === "settle-failed")[0]?.text).toContain("memo");
      expect(h.alerts.filter((a) => a.event === "forfeit-sent")).toEqual([]);
    }
  });

  it("still settles on a memo of exactly 100 bytes", async () => {
    const h = await discovered();
    h.rawQuotes = true;
    h.quote = () => withMemo("é".repeat(50));
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });
});

describe("a Loan of a kind the Bot does not know", () => {
  it("is still alerted, not settled, and not forfeited", async () => {
    const h = await discovered({ standard: 9 });
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.alerts.filter((a) => a.event === "unsupported-standard")).toHaveLength(1);
  });
});
