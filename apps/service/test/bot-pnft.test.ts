// The Settle Bot for a programmable NFT: the same rules as for a Core Card (Settle first, a Quote must be valid to count as
// under the debt, nothing is forfeited while a Settle's outcome is unknown), with the pNFT instructions and their accounts.
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  decodeNamedRuleSet,
  decodePnftMetadata,
  FORFEIT_PNFT_DISCRIMINATOR,
  FOUNDATION_RULE_SET_ADDRESS,
  forfeitStart,
  KASOR_PROGRAM_ADDRESS,
  SETTLE_PNFT_DISCRIMINATOR,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { type Address, address, getAddressEncoder, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { QuoteOutcome } from "../src/cc";
import { Harness, T0 } from "./bot-harness";
import { PNFT_METADATA, PNFT_MINT, patched } from "./pnft-fixtures";
import { CC_PROGRAM, REAL_QUOTE, TREASURY_WALLET } from "./support";

const BIG = { discoveryIntervalSecs: 100_000_000 };
const STRANGER = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
const OTHER_RENT = address("HZ5diKa4mpoTfoWvCqZcvs2bcx396VcDt7Agf62u66DV");
/** The Loan `createPnft` makes was drawn at T0 - 900 and its window ends at T0 + 3600. */
const START = Number(forfeitStart(BigInt(T0 + 3_600), BigInt(T0 - 900)));
const SEND = START + 45;

/** A Quote of Collector Crypt's shape; `null` for one that does not say what kind of Card it is for. */
const quoteAt = (price: string, standard: string | null = "pnft"): QuoteOutcome => {
  const { standard: _own, ...rest } = REAL_QUOTE as typeof REAL_QUOTE & { standard?: string };
  return {
    kind: "quote",
    quote: { ...rest, price, ...(standard === null ? {} : { standard }) } as never,
  };
};
/** A real, valid Quote one base unit under principal plus fee (20.20 USDC). */
const noCover = quoteAt("20199999");

const startsWith = (data: Uint8Array | undefined, prefix: ArrayLike<number>) =>
  !!data && Array.from(prefix).every((b, i) => data[i] === b);
const addresses = (instruction: Instruction | undefined) =>
  (instruction?.accounts ?? []).map((a) => a.address as Address);

/** The alerts raised, without the one every Loan gets when its Buyback Window ends unsettled. */
const raised = (h: Harness) => h.alerts.map((a) => a.event).filter((e) => e !== "unsettled-at-window-end");

async function discovered(loan = {}, settings = {}) {
  const h = await Harness.createPnft(loan, { ...BIG, ...settings });
  await h.bot.tick();
  return h;
}

describe("a pNFT Loan at its Deadline", () => {
  it("is discovered with its standard, and settled with settle_pnft by the Bot as caller and payer", async () => {
    const h = await discovered();
    expect(h.events("loan-discovered")[0]?.fields).toMatchObject({ card: PNFT_MINT, standard: 1 });
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    const settle = h.sent[0]?.instructions.at(-1);
    expect(startsWith(settle?.data as Uint8Array, SETTLE_PNFT_DISCRIMINATOR)).toBe(true);
    const names = addresses(settle);
    expect(names[0]).toBe(h.signer.address);
    expect(names[1]).toBe(h.signer.address);
    // the rent destination is the key at 1676 of the policy, and the rule set the Metadata names
    expect(names).toContain(h.rentDestination);
    expect(names).toContain(FOUNDATION_RULE_SET_ADDRESS);
    expect(h.events("loan-settled")[0]?.fields).toMatchObject({ card: PNFT_MINT, price: "28050000" });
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

  it("passes the rule set the Metadata names now, even a repointed one", async () => {
    const h = await discovered();
    const ruleAt = Buffer.from(PNFT_METADATA.data).indexOf(
      Buffer.from(getAddressEncoder().encode(FOUNDATION_RULE_SET_ADDRESS)),
    );
    h.accounts.set(
      [...h.accounts.keys()][0] as Address,
      patched(PNFT_METADATA, (d) => d.set(getAddressEncoder().encode(STRANGER), ruleAt)),
    );
    h.at(603);
    await h.bot.tick();
    const named = addresses(h.sent[0]?.instructions.at(-1));
    expect(named).toContain(STRANGER);
    expect(named).not.toContain(FOUNDATION_RULE_SET_ADDRESS);
  });

  describe("a Metadata whose shape the Bot cannot read", () => {
    /** A token standard Metaplex does not define: the strict reader refuses it, and so does the exit reader. */
    async function unreadable() {
      const h = await discovered();
      const odd = patched(PNFT_METADATA, (d) => {
        d[metadataTokenStandardOffset(d) + 1] = 9;
      });
      expect(decodePnftMetadata(odd.data), "the strict reader refuses it").toBeNull();
      expect(decodeNamedRuleSet(odd.data), "and the exit reader cannot place it").toEqual({
        kind: "unknown",
      });
      h.accounts.set([...h.accounts.keys()][0] as Address, odd);
      return h;
    }
    const foundationIn = (instructions: Instruction[]) =>
      addresses(instructions.at(-1)).includes(FOUNDATION_RULE_SET_ADDRESS);
    const refusesFoundation = (input: { instructions: Instruction[] }) =>
      foundationIn(input.instructions)
        ? { ok: false as const, error: "RuleSetMismatch", failedProgram: TOKEN_METADATA_PROGRAM_ADDRESS }
        : { ok: true as const };

    it("alerts once, simulates with the Foundation rule set and sends it when that simulates cleanly", async () => {
      const h = await unreadable();
      h.at(603);
      await h.bot.tick();
      expect(h.simulated).toHaveLength(1);
      expect(foundationIn(h.simulated[0]?.instructions ?? [])).toBe(true);
      expect(h.sent).toHaveLength(1);
      expect(foundationIn(h.sent[0]?.instructions ?? [])).toBe(true);
      expect(raised(h)).toEqual(["rule-set-unreadable"]);
    });

    it("tries none when Token Metadata refuses the Foundation rule set, and sends what simulated cleanly", async () => {
      const h = await unreadable();
      h.simulateResult = refusesFoundation;
      h.at(603);
      await h.bot.tick();
      expect(h.simulated.map((s) => foundationIn(s.instructions))).toEqual([true, false]);
      expect(h.sent).toHaveLength(1);
      expect(foundationIn(h.sent[0]?.instructions ?? [])).toBe(false);
      expect(raised(h)).toEqual(["rule-set-unreadable"]);
    });

    it("sends nothing and alerts that the Card cannot be moved when neither simulates cleanly, once however often it looks again", async () => {
      const h = await unreadable();
      h.simulateResult = () => ({ ok: false, error: "no", failedProgram: AUTH_RULES_PROGRAM_ADDRESS });
      h.quote = () => noCover;
      h.at(603);
      await h.bot.tick();
      h.now = SEND;
      await h.bot.tick();
      h.now = SEND + 4_000;
      await h.bot.tick();
      expect(h.sent).toEqual([]);
      expect(h.simulated.length).toBeGreaterThanOrEqual(4);
      expect(raised(h)).toEqual(["rule-set-unreadable", "card-cannot-be-moved"]);
      expect(h.loans.size).toBe(1);
    });

    it("sends no Settle either when neither simulates cleanly, and does not forfeit for that", async () => {
      const h = await unreadable();
      h.simulateResult = () => ({ ok: false, error: "no", failedProgram: TOKEN_METADATA_PROGRAM_ADDRESS });
      h.at(603);
      await h.bot.tick();
      expect(h.sent).toEqual([]);
      expect(raised(h)).toEqual(["rule-set-unreadable", "card-cannot-be-moved"]);
    });

    it("sends what it built for the Foundation rule set, through the normal handling, when the simulation fails for another reason", async () => {
      for (const failedProgram of [CC_PROGRAM, KASOR_PROGRAM_ADDRESS, undefined]) {
        const h = await unreadable();
        h.simulateResult = () => ({ ok: false, error: "refused", failedProgram, programError: "Whatever" });
        h.at(603);
        await h.bot.tick();
        expect(h.simulated, "one simulation, no second guess at the rule set").toHaveLength(1);
        expect(h.sent).toHaveLength(1);
        expect(foundationIn(h.sent[0]?.instructions ?? [])).toBe(true);
        expect(raised(h)).toEqual(["rule-set-unreadable"]);
      }
    });

    it("logs what it found, what failed elsewhere and what cannot be moved, with the Loan and the Card", async () => {
      const logged = (h: Harness, events: string[]) =>
        h.logger.records
          .filter((r) => events.includes(r.event))
          .map(({ level, event, fields }) => ({ level, event, fields }));
      const loan = expect.any(String);
      const found = await unreadable();
      found.simulateResult = refusesFoundation;
      found.at(603);
      await found.bot.tick();
      expect(logged(found, ["rule-set-unreadable", "rule-set-found-by-simulation"])).toEqual([
        { level: "warn", event: "rule-set-unreadable", fields: { loan: PNFT_MINT } },
        {
          level: "info",
          event: "rule-set-found-by-simulation",
          fields: { loan, card: PNFT_MINT, ruleSet: null },
        },
      ]);
      const elsewhere = await unreadable();
      elsewhere.simulateResult = () => ({ ok: false, error: "refused", failedProgram: CC_PROGRAM });
      elsewhere.at(603);
      await elsewhere.bot.tick();
      expect(logged(elsewhere, ["simulation-failed-elsewhere"])).toEqual([
        {
          level: "warn",
          event: "simulation-failed-elsewhere",
          fields: { loan, card: PNFT_MINT, error: "refused", failedProgram: CC_PROGRAM },
        },
      ]);
      const stuck = await unreadable();
      stuck.simulateResult = (input: { instructions: Instruction[] }) =>
        foundationIn(input.instructions)
          ? {
              ok: false,
              error: "no",
              failedProgram: AUTH_RULES_PROGRAM_ADDRESS,
              programError: "RuleSetMismatch",
            }
          : { ok: false, error: "no", failedProgram: TOKEN_METADATA_PROGRAM_ADDRESS };
      stuck.at(603);
      await stuck.bot.tick();
      expect(logged(stuck, ["card-cannot-be-moved"])).toEqual([
        {
          level: "error",
          event: "card-cannot-be-moved",
          fields: {
            loan,
            card: PNFT_MINT,
            failures: [`${FOUNDATION_RULE_SET_ADDRESS}: RuleSetMismatch`, "no rule set: no"],
          },
        },
      ]);
    });

    it("applies the same choice to a forfeiture", async () => {
      const h = await unreadable();
      h.simulateResult = refusesFoundation;
      h.quote = () => noCover;
      h.at(603);
      await h.bot.tick();
      h.now = SEND;
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
      expect(startsWith(h.sent[0]?.instructions.at(-1)?.data as Uint8Array, FORFEIT_PNFT_DISCRIMINATOR)).toBe(
        true,
      );
      expect(foundationIn(h.sent[0]?.instructions ?? [])).toBe(false);
      expect(raised(h)).toEqual(["rule-set-unreadable", "forfeit-sent"]);
    });

    it("sends nothing for a forfeiture when neither simulates cleanly", async () => {
      const h = await unreadable();
      h.simulateResult = () => ({ ok: false, error: "no", failedProgram: TOKEN_METADATA_PROGRAM_ADDRESS });
      h.quote = () => noCover;
      h.at(603);
      await h.bot.tick();
      h.now = SEND;
      await h.bot.tick();
      expect(h.sent).toEqual([]);
      expect(raised(h)).toContain("card-cannot-be-moved");
    });
  });

  it("settles with the rule set the lenient reader finds when only something after it is odd", async () => {
    const h = await discovered();
    const odd = patched(PNFT_METADATA, (d) => {
      d[metadataTokenStandardOffset(d) + 1] = 5;
    });
    // 5 is a standard Metaplex defines: the strict reader reads it and the Card is not a pNFT, but the exit still passes the rule set.
    expect(decodeNamedRuleSet(odd.data)).toEqual({ kind: "some", key: FOUNDATION_RULE_SET_ADDRESS });
    h.accounts.set([...h.accounts.keys()][0] as Address, odd);
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(addresses(h.sent[0]?.instructions.at(-1))).toContain(FOUNDATION_RULE_SET_ADDRESS);
    expect(h.events("rule-set-unreadable")).toHaveLength(0);
  });

  it("settles from the recovery time at a price under the Floor that still covers the debt, as for a Core Card", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("21000000");
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.events("price-below-floor")).toHaveLength(1);
    h.at(3_001);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });
});

describe("a Quote whose unsigned standard is not the Loan's", () => {
  // The field is not covered by the Quote's signature and nobody has recorded what Collector Crypt sends for a pNFT: the Bot
  // trusts the Loan's standard and the signed fields, and tells a person once so that the difference is looked at.
  it("is settled on when it covers the debt, with a person told once under its own alert kind", async () => {
    for (const standard of ["core", null, "nft"]) {
      const h = await discovered();
      h.quote = () => quoteAt("28050000", standard);
      h.at(603);
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
      expect(raised(h)).toEqual(["quote-standard-unexpected"]);
      expect(h.events("quote-standard-unexpected")).toHaveLength(1);
    }
  });

  it("is forfeited on when it is valid and under the debt, past the forfeiture time", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("1000", "core");
    h.at(603);
    await h.bot.tick();
    h.now = SEND + 5;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(raised(h)).toEqual(["quote-standard-unexpected", "forfeit-sent"]);
  });

  it("does not use the alert of a Quote that cannot be validated", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("28050000", "core");
    h.at(603);
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "quote-invalid")).toEqual([]);
  });

  it("says nothing for a Core Loan whose Quote says core or nothing, and tells a person once when it says pnft", async () => {
    for (const [standard, told] of [
      ["core", 0],
      [null, 0],
      ["pnft", 1],
    ] as const) {
      const h = await Harness.create({}, BIG);
      await h.bot.tick();
      h.quote = () => quoteAt("28050000", standard);
      h.at(603);
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
      expect(h.alerts.filter((a) => a.event === "quote-standard-unexpected")).toHaveLength(told);
    }
  });
});

describe("forfeiting a pNFT Loan", () => {
  it("sends forfeit_pnft after the forfeiture time when a valid Quote is under the debt, with the Bot as caller and the Treasury as owner", async () => {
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
    const forfeit = h.sent[0]?.instructions.at(-1);
    expect(startsWith(forfeit?.data as Uint8Array, FORFEIT_PNFT_DISCRIMINATOR)).toBe(true);
    const names = addresses(forfeit);
    expect(names[0]).toBe(h.signer.address);
    expect(names).toContain(TREASURY_WALLET);
    expect(names).toContain(FOUNDATION_RULE_SET_ADDRESS);
    expect(raised(h)).toEqual(["forfeit-sent"]);
  });

  it("settles instead when the Quote covers the debt, even at the forfeiture time", async () => {
    const h = await discovered();
    h.now = SEND + 10;
    await h.bot.tick();
    expect(startsWith(h.sent[0]?.instructions.at(-1)?.data as Uint8Array, SETTLE_PNFT_DISCRIMINATOR)).toBe(
      true,
    );
    expect(raised(h)).toEqual([]);
  });

  it("forfeits nothing while a Settle's outcome is unknown", async () => {
    const h = await discovered();
    h.sendResult = () => ({
      ok: false,
      error: "not confirmed",
      uncertain: { signature: "PENDING", lastValidBlockHeight: 99n },
    });
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    h.quote = () => noCover;
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(raised(h)).toEqual(["settle-not-confirmed"]);
  });

  it("forfeits nothing when Collector Crypt gave no answer, as for a Core Card", async () => {
    const h = await discovered();
    h.quote = () => ({ kind: "unavailable", cause: "api-down", status: 503, detail: "down" });
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.alerts.map((a) => a.event)).toContain("forfeit-held-unknown-quote");
  });
});

describe("what the Bot will not guess", () => {
  it("alerts a Loan whose standard it does not know, sends nothing, and forfeits nothing", async () => {
    const h = await discovered({ standard: 9 });
    h.quote = () => noCover;
    h.at(603);
    await h.bot.tick();
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.quoteCalls).toBe(0);
    expect(h.alerts.filter((a) => a.event === "unsupported-standard")).toHaveLength(1);
  });

  it("alerts a pNFT Loan once when it was given no lookup table of its own, and sends what is measured to fit", async () => {
    const h = await Harness.createPnft({}, BIG);
    h.pnftTable = false;
    h.bot = h.build(BIG);
    h.sendResult = () => ({ ok: false, error: "1,482 bytes", programError: "transaction-too-large" });
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "pnft-not-configured")).toHaveLength(1);
    expect(h.alerts.map((a) => a.event)).toContain("forfeit-held-covering-quote");
    expect(h.alerts.map((a) => a.event)).not.toContain("forfeit-sent");
  });

  it("alerts a transaction that does not fit, and does not forfeit for it", async () => {
    const h = await discovered();
    h.sendResult = () => ({
      ok: false,
      error: "the transaction is 1,290 bytes, over the 1,232 limit",
      programError: "transaction-too-large",
    });
    h.at(603);
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "transaction-too-large")).toHaveLength(1);
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.alerts.map((a) => a.event)).not.toContain("forfeit-sent");
    expect(h.alerts.map((a) => a.event)).toContain("forfeit-held-covering-quote");
  });

  it("alerts a forfeit that does not fit and retries it later", async () => {
    const h = await discovered();
    h.quote = () => noCover;
    h.sendResult = () => ({ ok: false, error: "too large", programError: "transaction-too-large" });
    h.now = SEND;
    await h.bot.tick();
    expect(raised(h)).toEqual(["transaction-too-large"]);
    expect(h.loans.size).toBe(1);
  });

  it("treats an unreadable Metadata as a Settle that cannot be built, not as a refusal", async () => {
    const h = await discovered();
    h.accounts.clear();
    h.quote = () => noCover;
    h.now = SEND + 10;
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.events("card-unreadable").length).toBeGreaterThan(0);
    // a person hears of it at the first look, once, instead of at the window's end
    h.now = SEND + 4_000;
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "card-unreadable")).toHaveLength(1);
  });

  it("alerts a Metadata that is not Token Metadata's the same way", async () => {
    const h = await discovered();
    const key = [...h.accounts.keys()][0] as Address;
    h.accounts.set(key, { ...PNFT_METADATA, owner: STRANGER });
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.alerts.filter((a) => a.event === "card-unreadable")).toHaveLength(1);
  });
});

/** The offset of the Metadata's token standard option tag, found by walking the fields before it. */
function metadataTokenStandardOffset(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset);
  let o = 65;
  for (let i = 0; i < 3; i++) o += 4 + view.getUint32(o, true);
  o += 2;
  o += data[o] === 1 ? 1 + 4 + view.getUint32(o + 1, true) * 34 : 1;
  o += 2;
  o += data[o] === 1 ? 2 : 1;
  return o;
}

describe("watching the rule set's revision for Cards already held", () => {
  const DEVNET = 2;
  const tick = async (h: Harness) => {
    await h.bot.tick();
  };

  it("says nothing while the latest revision is the reviewed one", async () => {
    const h = await Harness.createPnft({}, BIG, DEVNET);
    await tick(h);
    expect(h.notices).toEqual([]);
  });

  it("tells a person once when it is not, at the first discovery and not at each one after, even with no Loan open", async () => {
    const h = await Harness.createPnft({}, { discoveryIntervalSecs: 10 }, DEVNET + 1);
    h.loans.clear();
    await tick(h);
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]?.event).toBe("rule-set-revision-unreviewed");
    expect(h.notices[0]?.text).toContain(`latest revision is ${DEVNET}`);
    for (let i = 1; i <= 3; i++) {
      h.now += 20;
      await tick(h);
    }
    expect(h.notices).toHaveLength(1);
  });

  it("tells a person when the rule set cannot be read at all", async () => {
    const h = await Harness.createPnft({}, BIG, DEVNET);
    h.accounts.delete(FOUNDATION_RULE_SET_ADDRESS);
    await tick(h);
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]?.text).toContain("could not be read");
  });

  it("is not stopped by a webhook that is down, and keeps settling", async () => {
    const h = await Harness.createPnft({}, BIG, DEVNET + 1);
    h.noticeFails = true;
    await tick(h);
    h.at(603);
    await tick(h);
    expect(h.sent).toHaveLength(1);
  });

  it("watches nothing when it was not told the reviewed revision", async () => {
    const h = await Harness.createPnft({}, BIG);
    await tick(h);
    expect(h.notices).toEqual([]);
  });
});

describe("the cc_buyback program it was tested against", () => {
  const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4]);
  const CHANGED = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 9, 9, 9, 9]);

  it("sends the pNFT Settle as usual while the deployed program is the tested one, and says nothing", async () => {
    const h = await Harness.createPnft({}, BIG);
    h.installCcBuyback(ELF, ELF, BIG);
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.notices).toEqual([]);
  });

  it("stops the pNFT work when it differs: nothing sent, not even a forfeiture, a person told once for the program and once for the Loan", async () => {
    const h = await Harness.createPnft({}, BIG);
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
    expect(h.alerts.filter((a) => a.event === "cc-buyback-changed")).toHaveLength(1);
    expect(h.alerts.filter((a) => a.event === "forfeit-sent")).toEqual([]);
  });

  it("keeps settling a Core Loan, whose accounts the hash was not about", async () => {
    const h = await Harness.create({}, BIG);
    h.installCcBuyback(CHANGED, ELF, BIG);
    await h.bot.tick();
    h.quote = () => quoteAt("28050000", null);
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });

  it("starts again when the program is back to the tested one", async () => {
    const h = await Harness.createPnft({}, { discoveryIntervalSecs: 10 });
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

  it("holds the pNFT work until the program has been read once, and tells a person when it cannot be", async () => {
    const h = await Harness.createPnft({}, BIG);
    h.installCcBuyback(ELF, ELF, BIG);
    h.accounts.delete(CC_PROGRAM);
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toEqual([]);
    expect(h.notices.map((n) => n.event)).toEqual(["cc-buyback-changed"]);
  });
});

describe("a covering Quote whose memo a pNFT Settle would refuse", () => {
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
      h.now = SEND + 4_000;
      await h.bot.tick();
      expect(h.sent).toEqual([]);
      expect(h.alerts.filter((a) => a.event === "settle-failed")).toHaveLength(1);
      expect(h.alerts.filter((a) => a.event === "settle-failed")[0]?.text).toContain("memo");
      expect(h.alerts.filter((a) => a.event === "loan-job-failed")).toEqual([]);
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
