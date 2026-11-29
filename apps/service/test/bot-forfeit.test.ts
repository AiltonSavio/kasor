import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptSettleQuote,
  findClaimTokenAddress,
  forfeitStart,
  getForfeitInstructionDataDecoder,
  getSettleInstructionDataDecoder,
  LoanState,
} from "@card-margin/sdk";
import { address, generateKeyPair, getBase64Decoder, getBase64Encoder, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { QuoteFailure, QuoteOutcome } from "../src/cc";
import type { LoanExit } from "../src/chain";
import { Harness, T0 } from "./bot-harness";
import { CARD, REAL_QUOTE, TREASURY_WALLET, USDC_MINT } from "./support";

/** Two more Cards, for the tests with several Loans. Neither is an account any instruction names. */
const CARD_B = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
const CARD_C = address("HZ5diKa4mpoTfoWvCqZcvs2bcx396VcDt7Agf62u66DV");
const BIG = { discoveryIntervalSecs: 100_000_000 };
/** The Loan `Harness.create` makes was drawn at T0 - 900 and its window ends at T0 + 3600: ten days after the Draw wins. */
const START = Number(forfeitStart(BigInt(T0 + 3_600), BigInt(T0 - 900)));
const quoteAt = (price: string): QuoteOutcome => ({
  kind: "quote",
  quote: { ...REAL_QUOTE, price } as unknown as CollectorCryptSettleQuote,
});
/** The only "no covering Quote" there is: a real, valid Quote one base unit under principal plus fee (20.20 USDC). */
const noQuote: QuoteOutcome = quoteAt("20199999");
const unknown = (cause: QuoteFailure, status = 503): QuoteOutcome => ({
  kind: "unavailable",
  cause,
  status,
  detail: cause,
});
/** Seconds the Bot waits after the forfeiture time before it sends, so the cluster's clock is surely past it. */
const SLACK = 45;
const SEND = START + SLACK;

const FORFEIT_DISCRIMINATOR = (instructions: readonly Instruction[]) => {
  const data = instructions.at(-1)?.data ?? new Uint8Array();
  return getForfeitInstructionDataDecoder().decode(data);
};

/** Ticks at each moment the Bot asks to be woken, until `to`, then once at `to`. */
async function advance(h: Harness, to: number) {
  while (h.now < to) {
    const wake = await h.bot.tick();
    h.now = Math.min(Math.max(wake, h.now + 1), to);
  }
  await h.bot.tick();
}

async function discovered(loanOverrides = {}, settings = {}) {
  const h = await Harness.create(loanOverrides, { ...BIG, ...settings });
  h.quote = () => noQuote;
  await h.bot.tick();
  return h;
}

describe("the time of forfeiture", () => {
  it("is ten days after the Draw here, the same arithmetic as the program", () => {
    expect(START).toBe(T0 - 900 + 259_200 + 604_800);
    // a later window end wins: window end plus seven days
    expect(Number(forfeitStart(BigInt(T0 + 500_000), BigInt(T0 - 900)))).toBe(T0 + 500_000 + 604_800);
  });
});

describe("forfeiting an unpaid Loan", () => {
  it("does not send `forfeit` before the time plus the slack, and sends it at that second", async () => {
    const h = await discovered();
    h.now = T0 + 602;
    await h.bot.tick();
    h.now = SEND - 1;
    const wake = await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    expect(wake).toBe(SEND);
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(FORFEIT_DISCRIMINATOR(h.sent[0]?.instructions ?? []).expectedLoanNumber).toBe(2n);
  });

  it("does not send at the forfeiture time itself: the cluster's clock may still be behind", async () => {
    const h = await discovered();
    h.now = START;
    await h.bot.tick();
    expect(h.sent).toHaveLength(0);
  });

  it("treats `ForfeitNotOpen` as not yet: no alert, one more try a minute later", async () => {
    const h = await discovered();
    h.sendResult = (n) =>
      n === 1
        ? { ok: false, error: "simulation failed", programError: "ForfeitNotOpen" }
        : { ok: true, signature: "OK" };
    h.now = SEND;
    const wake = await h.bot.tick();
    expect(wake).toBe(SEND + 60);
    expect(h.alerts.filter((a) => a.event === "forfeit-failed")).toHaveLength(0);
    expect(h.events("forfeit-failed")).toHaveLength(0);
    h.now = wake;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
  });

  it("moves the Card to the Config's Treasury with the Bot as caller, paying nothing and naming no buyer", async () => {
    const h = await discovered();
    h.now = SEND;
    await h.bot.tick();
    const sent = h.sent[0];
    expect(sent?.feePayer.address).toBe(h.signer.address);
    const instructions = sent?.instructions ?? [];
    expect(instructions.map((i) => i.programAddress)).toEqual([
      "ComputeBudget111111111111111111111111111111",
      CARD_MARGIN_PROGRAM_ADDRESS,
    ]);
    const accounts = (instructions[1]?.accounts ?? []).map((a) => a.address);
    expect(accounts).toContain(TREASURY_WALLET);
    expect(accounts).toContain(CARD);
    expect(accounts).toContain(h.signer.address);
    expect(accounts).toContain(await findClaimTokenAddress(h.player, USDC_MINT));
  });

  it("sends it once, tells the log and the webhook, and forgets the Loan", async () => {
    const h = await discovered();
    h.now = SEND;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")[0]?.fields).toMatchObject({ signature: "SIG", loanNumber: 2n });
    expect(h.alerts.map((a) => a.event)).toContain("forfeit-sent");
    h.now = START + 100_000;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });

  it("forfeits every eligible Loan, not a chosen few", async () => {
    const h = await discovered();
    const other = CARD_B;
    const third = CARD_C;
    await h.addLoan(other, { loanNumber: 51n, drawnAt: BigInt(T0 - 900), windowEnd: BigInt(T0 + 3_600) });
    await h.addLoan(third, { loanNumber: 52n, drawnAt: BigInt(T0 - 900), windowEnd: BigInt(T0 + 3_600) });
    h.bot = h.build({ ...BIG });
    await h.bot.tick();
    h.now = SEND;
    await h.bot.tick();
    const numbers = h.sent.map((s) => FORFEIT_DISCRIMINATOR(s.instructions).expectedLoanNumber).sort();
    expect(numbers).toEqual([2n, 51n, 52n]);
  });

  it("never forfeits a Loan of version 1, whatever the time", async () => {
    const h = await discovered({ version: 1 });
    for (const at of [START, START + 86_400 * 400]) {
      h.now = at;
      await h.bot.tick();
    }
    expect(h.sent).toHaveLength(0);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
  });
});

describe("a Settle always comes first", () => {
  it("settles instead when a Quote covers the debt at the forfeiture time", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("20200000");
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(
      getSettleInstructionDataDecoder().decode(h.sent[0]?.instructions[2]?.data ?? new Uint8Array())
        .expectedLoanNumber,
    ).toBe(2n);
    expect(h.events("loan-settled")).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
  });

  it("forfeits when the Quote is one base unit under the debt, and settles at the debt", async () => {
    const under = await discovered();
    under.quote = () => quoteAt("20199999");
    under.now = SEND;
    await under.bot.tick();
    expect(FORFEIT_DISCRIMINATOR(under.sent[0]?.instructions ?? []).expectedLoanNumber).toBe(2n);
    expect(under.events("price-below-debt")).toHaveLength(1);

    const at = await discovered();
    at.quote = () => quoteAt("20200000");
    at.now = SEND;
    await at.bot.tick();
    expect(at.events("loan-settled")).toHaveLength(1);
  });

  const UNKNOWN_CAUSES: [QuoteFailure, number][] = [
    ["insufficient-float", 503],
    ["api-down", 502],
    ["rate-limited", 429],
    ["busy", 0],
    ["rejected", 403],
    ["not-owner", 403],
    ["signer-mismatch", 503],
    ["card-invalid", 409],
  ];

  it.each(UNKNOWN_CAUSES)(
    "%s is not Collector Crypt refusing to buy: no forfeit, an alert, and it keeps asking",
    async (cause, status) => {
      const h = await discovered();
      h.quote = () => unknown(cause, status);
      h.now = SEND;
      await h.bot.tick();
      expect(h.sent).toHaveLength(0);
      expect(h.alerts.filter((a) => a.event === "forfeit-held-unknown-quote")).toHaveLength(1);
      expect(h.alerts.find((a) => a.event === "forfeit-held-unknown-quote")?.lastReason).toBe(cause);
      const asked = h.quoteCalls;
      // ten days on: still no forfeit, still asking, and one alert a day at most
      for (let day = 1; day <= 10; day++) {
        const at = SEND + day * 86_400;
        while (h.now < at) {
          const wake = await h.bot.tick();
          h.now = Math.min(Math.max(wake, h.now + 1), at);
        }
        await h.bot.tick();
      }
      expect(h.sent).toHaveLength(0);
      expect(h.quoteCalls).toBeGreaterThan(asked);
      expect(h.quoteCalls - asked).toBeLessThanOrEqual(10 * 5);
      const held = h.alerts.filter((a) => a.event === "forfeit-held-unknown-quote").length;
      expect(held).toBeGreaterThanOrEqual(10);
      expect(held).toBeLessThanOrEqual(12);
    },
  );

  it("forfeits on a real Quote under the debt, and on nothing else", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("20199999");
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("price-below-debt")).toHaveLength(1);
  });

  it("does not take the answer of a Quote that is not valid for a Quote at all", async () => {
    for (const price of ["", "abc", "-5", "1.5", "0x10"]) {
      const h = await discovered();
      h.quote = () => ({
        kind: "unavailable",
        cause: "api-down",
        status: 200,
        detail: `unreadable Quote price ${price}`,
      });
      h.now = SEND;
      await h.bot.tick();
      expect(h.sent).toHaveLength(0);
    }
  });

  describe("the one switch for all Loans at once", () => {
    const WAIT = 86_400;

    it("forfeits an unknown-answer Loan only once the switch's time has passed after the forfeiture time", async () => {
      for (const cause of ["api-down", "rate-limited", "busy", "insufficient-float"] as const) {
        const h = await discovered({}, { forfeitWhenUnknownAfterSecs: WAIT });
        h.quote = () => unknown(cause);
        h.now = SEND;
        await h.bot.tick();
        h.now = START + WAIT - 1;
        await h.bot.tick();
        expect(h.sent).toHaveLength(0);
        h.now = START + WAIT + SLACK;
        await h.bot.tick();
        expect(h.sent).toHaveLength(1);
        expect(FORFEIT_DISCRIMINATOR(h.sent[0]?.instructions ?? []).expectedLoanNumber).toBe(2n);
      }
    });

    it("never forfeits for the causes that need a person, switch or no switch", async () => {
      for (const cause of ["card-invalid", "not-owner", "signer-mismatch", "rejected"] as const) {
        const h = await discovered({}, { forfeitWhenUnknownAfterSecs: WAIT });
        h.quote = () => unknown(cause);
        h.now = START + 30 * 86_400;
        await h.bot.tick();
        expect(h.sent).toHaveLength(0);
      }
    });

    it("applies to every eligible Loan alike, not to a chosen few", async () => {
      const h = await discovered({}, { forfeitWhenUnknownAfterSecs: WAIT });
      await h.addLoan(CARD_B, {
        loanNumber: 51n,
        drawnAt: BigInt(T0 - 900),
        windowEnd: BigInt(T0 + 3_600),
      });
      h.bot = h.build({ ...BIG, forfeitWhenUnknownAfterSecs: WAIT });
      await h.bot.tick();
      h.quote = () => unknown("api-down");
      h.now = SEND;
      await h.bot.tick();
      await advance(h, SEND + WAIT);
      expect(h.sent).toHaveLength(2);
    });

    it("is off unless it is set", async () => {
      const h = await discovered();
      h.quote = () => unknown("api-down");
      h.now = START + 365 * 86_400;
      await h.bot.tick();
      expect(h.sent).toHaveLength(0);
    });

    it("is announced loudly when the Bot starts with it on, and not when it is off", async () => {
      const on = await discovered({}, { forfeitWhenUnknownAfterSecs: WAIT });
      expect(on.events("forfeit-when-unknown-enabled")).toHaveLength(1);
      expect(on.events("forfeit-when-unknown-enabled")[0]).toMatchObject({ level: "error" });
      const off = await discovered();
      expect(off.events("forfeit-when-unknown-enabled")).toHaveLength(0);
    });
  });

  it("does not forfeit a Loan whose Settle fails with a covering Quote: it alerts and keeps trying", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("28050000");
    h.sendResult = () => ({ ok: false, error: "simulation failed", programError: "AllowanceExhausted" });
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    expect(h.alerts.filter((a) => a.event === "settle-failed")).toHaveLength(1);
    // at the forfeiture time it says again that the Loan is held for a person
    expect(h.alerts.filter((a) => a.event === "forfeit-held-covering-quote")).toHaveLength(1);
    h.now = START + 1_000_000;
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "settle-failed")).toHaveLength(1);
    expect(h.sent.every((s) => s.instructions.length === 3)).toBe(true);
  });
});

describe("a Settle whose outcome is uncertain", () => {
  const uncertain = {
    ok: false as const,
    error: "not confirmed",
    uncertain: { signature: "UNC", lastValidBlockHeight: 5n },
  };

  async function withUncertainSettle() {
    const h = await discovered();
    h.quote = () => quoteAt("28050000");
    h.sendResult = () => uncertain;
    h.now = T0 + 602;
    await h.bot.tick();
    h.quote = () => noQuote;
    return h;
  }

  it("raises an alert at once, once, for a Settle that did not confirm", async () => {
    const h = await withUncertainSettle();
    expect(h.alerts.filter((a) => a.event === "settle-not-confirmed")).toHaveLength(1);
    h.now = T0 + 700;
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "settle-not-confirmed")).toHaveLength(1);
  });

  it("blocks a forfeit while its status is unknown", async () => {
    const h = await withUncertainSettle();
    h.now = SEND;
    await h.bot.tick();
    h.now = START + 60;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
  });

  it("forfeits once its blockhash expired without it landing", async () => {
    const h = await withUncertainSettle();
    h.statuses.set("UNC", "failed");
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(2);
    expect(FORFEIT_DISCRIMINATOR(h.sent[1]?.instructions ?? []).expectedLoanNumber).toBe(2n);
  });

  it("does not forfeit a Loan whose Settle did confirm, and says how it ended", async () => {
    const h = await withUncertainSettle();
    h.statuses.set("UNC", "confirmed");
    h.loans.clear();
    h.exit = { kind: "settled", signature: "UNC", caller: h.signer.address, price: 28_050_000n };
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    // our own Settle, seen late: logged as settled, not as someone else's
    expect(h.events("loan-settled")).toHaveLength(1);
    expect(h.events("loan-settled")[0]?.fields).toMatchObject({ late: true, signature: "UNC" });
  });
});

describe("a forfeit that fails", () => {
  it("alerts once, leaves the Loan alone and tries again no sooner than an hour later", async () => {
    const h = await discovered();
    h.sendResult = () => ({ ok: false, error: "simulation failed", programError: "CardFrozen" });
    h.now = SEND;
    const wake = await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(wake - START).toBeGreaterThanOrEqual(3_600);
    expect(h.alerts.filter((a) => a.event === "forfeit-failed")).toHaveLength(1);
    expect(h.events("forfeit-failed")[0]).toMatchObject({ level: "error" });
    expect(h.events("forfeit-failed")[0]?.fields).toMatchObject({ programError: "CardFrozen" });
    // still there
    expect([...h.loans.values()].every((l) => l.state === LoanState.Drawn)).toBe(true);
    h.now = wake;
    const next = await h.bot.tick();
    expect(h.sent).toHaveLength(2);
    expect(next - wake).toBeGreaterThanOrEqual(3_600);
    expect(h.alerts.filter((a) => a.event === "forfeit-failed")).toHaveLength(1);
  });

  it("does not loop tightly over a day of failures", async () => {
    const h = await discovered();
    h.sendResult = () => ({ ok: false, error: "simulation failed", programError: "CardFrozen" });
    h.now = SEND;
    while (h.now < START + 86_400) {
      const wake = await h.bot.tick();
      h.now = Math.max(wake, h.now + 1);
    }
    expect(h.sent.length).toBeLessThanOrEqual(26);
  });

  it("forfeits after a frozen Card is thawed", async () => {
    const h = await discovered();
    let frozen = true;
    h.sendResult = () =>
      frozen
        ? { ok: false, error: "simulation failed", programError: "CardFrozen" }
        : { ok: true, signature: "OK" };
    h.now = SEND;
    const wake = await h.bot.tick();
    frozen = false;
    h.now = wake;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
  });
});

describe("a Loan that closed", () => {
  const forfeited: LoanExit = {
    kind: "forfeited",
    signature: "FF",
    caller: address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w"),
    principal: 20_000_000n,
    receiptBalance: 3_000n,
    receiptSwept: 2_000n,
  };

  it("is classified as forfeited, with principal and receipt amounts, and is finished", async () => {
    const h = await Harness.create({}, BIG);
    await h.bot.tick();
    h.loans.clear();
    h.exit = forfeited;
    h.at(602);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(0);
    expect(h.sent).toHaveLength(0);
    expect(h.events("loan-forfeited")).toHaveLength(1);
    expect(h.events("loan-forfeited")[0]?.fields).toMatchObject({
      signature: "FF",
      principal: 20_000_000n,
      receiptBalance: 3_000n,
      receiptSwept: 2_000n,
    });
    expect(h.events("loan-closed-by-other")).toHaveLength(0);
    expect(h.alerts).toHaveLength(0);
  });

  it("is noticed when a forfeit by someone else lands while the Bot's own Settle fails", async () => {
    const h = await Harness.create({}, BIG);
    h.sendResult = () => {
      h.loans.clear();
      h.exit = forfeited;
      return { ok: false, error: "simulation failed", programError: "AccountNotInitialized" };
    };
    await h.bot.tick();
    h.at(602);
    await h.bot.tick();
    expect(h.events("loan-forfeited")).toHaveLength(1);
    expect(h.events("settle-failed")).toHaveLength(0);
    h.at(5_000);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });

  it("names the other ways a Loan can end, asks for the number it tracked, and falls back when the history cannot be read", async () => {
    for (const [exit, event] of [
      [{ kind: "settled", signature: "S", caller: "x" as never, price: 1n }, "loan-settled-by-other"],
      [{ kind: "reclaimed", signature: "R" }, "loan-reclaimed"],
      [null, "loan-closed-by-other"],
    ] as const) {
      const h = await Harness.create({}, BIG);
      await h.bot.tick();
      h.loans.clear();
      h.exit = exit as LoanExit | null;
      h.at(602);
      await h.bot.tick();
      expect(h.events(event)).toHaveLength(1);
      expect(h.exitAsked).toEqual([2n]);
    }
    const h = await Harness.create({}, BIG);
    await h.bot.tick();
    h.loans.clear();
    h.exitFails = true;
    h.at(602);
    await h.bot.tick();
    expect(h.events("loan-closed-by-other")).toHaveLength(1);
  });
});

describe("a Quote counts as under the debt only if it was good enough to settle on", () => {
  const quoteFor = async (h: Harness, options: Parameters<Harness["signedQuote"]>[0]) => {
    h.rawQuotes = true;
    const q = await h.signedQuote(options);
    h.quote = () => ({ kind: "quote", quote: q });
  };
  const noForfeit = async (h: Harness, why: string) => {
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    expect(h.alerts.find((a) => a.event === "forfeit-held-unknown-quote")?.lastReason).toBe(
      `quote-invalid:${why}`,
    );
  };

  it("forfeits on a Quote that is valid in every way and one base unit under the debt", async () => {
    const h = await discovered();
    await quoteFor(h, { price: 20_199_999n, expiresAt: SEND + 600 });
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
  });

  it("does not forfeit on a Quote with a price of zero", async () => {
    const h = await discovered();
    await quoteFor(h, { price: 0n, expiresAt: SEND + 600 });
    await noForfeit(h, "price-not-positive");
  });

  it("does not forfeit on a Quote that has already expired", async () => {
    const h = await discovered();
    await quoteFor(h, { price: 20_199_999n, expiresAt: SEND - 1 });
    await noForfeit(h, "expired");
    const epoch = await discovered();
    await quoteFor(epoch, { price: 20_199_999n, expiresAt: 1_000 });
    await noForfeit(epoch, "expired");
  });

  it("does not forfeit on a Quote whose Ed25519 data is not the digest of it, as with junk data", async () => {
    const h = await discovered();
    h.rawQuotes = true;
    h.quote = () => ({
      kind: "quote",
      quote: {
        ...REAL_QUOTE,
        price: "20199999",
        expiresAt: SEND + 600,
      } as unknown as CollectorCryptSettleQuote,
    });
    await noForfeit(h, "not-for-this-custody");
  });

  it("does not forfeit on a Quote for another Card or another Custody", async () => {
    const card = await discovered();
    await quoteFor(card, { price: 20_199_999n, expiresAt: SEND + 600, card: CARD_B });
    await noForfeit(card, "not-for-this-custody");
    const custody = await discovered();
    await quoteFor(custody, { price: 20_199_999n, expiresAt: SEND + 600, custody: CARD_C });
    await noForfeit(custody, "not-for-this-custody");
  });

  it("does not forfeit on a Quote signed by a key that is not the policy's quote signer", async () => {
    const h = await discovered();
    await quoteFor(h, { price: 20_199_999n, expiresAt: SEND + 600, key: await generateKeyPair() });
    await noForfeit(h, "not-signed-by-the-policy-signer");
  });

  it("does not forfeit on a Quote whose signature does not verify", async () => {
    const h = await discovered();
    h.rawQuotes = true;
    const q = await h.signedQuote({ price: 20_199_999n, expiresAt: SEND + 600 });
    const bytes = new Uint8Array(getBase64Encoder().encode(q.ed25519Instruction.data));
    bytes[50] = (bytes[50] ?? 0) ^ 0xff;
    h.quote = () => ({
      kind: "quote",
      quote: {
        ...q,
        ed25519Instruction: { ...q.ed25519Instruction, data: getBase64Decoder().decode(bytes) },
      },
    });
    await noForfeit(h, "signature-invalid");
  });

  it("does not forfeit when the policy account cannot be read, since the signer is then not known", async () => {
    const h = await discovered();
    await quoteFor(h, { price: 20_199_999n, expiresAt: SEND + 600 });
    h.policyMissing = true;
    await noForfeit(h, "policy-unreadable");
  });

  describe("a Quote the Bot cannot validate is still settled on when its price covers the debt", () => {
    // `cc_buyback` checks the Quote itself and the payout rule checks the real USDC increase, so settling is safe; refusing
    // to would stop every Settle the day Collector Crypt changed the policy's layout or the message prefix.
    const covering = 50_000_000n;
    const variants: [string, (h: Harness) => Promise<void>][] = [
      [
        "signed by a key that is not the policy's",
        async (h) => quoteFor(h, { price: covering, expiresAt: T0 + 5_000, key: await generateKeyPair() }),
      ],
      [
        "for another Custody",
        async (h) => quoteFor(h, { price: covering, expiresAt: T0 + 5_000, custody: CARD_C }),
      ],
      [
        "for another Card",
        async (h) => quoteFor(h, { price: covering, expiresAt: T0 + 5_000, card: CARD_B }),
      ],
      [
        "with the policy account unreadable",
        async (h) => {
          await quoteFor(h, { price: covering, expiresAt: T0 + 5_000 });
          h.policyMissing = true;
        },
      ],
      [
        "with junk Ed25519 data",
        async (h) => {
          h.rawQuotes = true;
          h.quote = () => ({
            kind: "quote",
            quote: {
              ...REAL_QUOTE,
              price: String(covering),
              expiresAt: T0 + 5_000,
            } as unknown as CollectorCryptSettleQuote,
          });
        },
      ],
    ];

    it.each(variants)("settles on a Quote %s", async (_name, arrange) => {
      const h = await discovered();
      await arrange(h);
      h.now = T0 + 602;
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
      expect(h.sent[0]?.instructions).toHaveLength(3);
      expect(h.events("loan-settled")).toHaveLength(1);
      expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    });

    it("settles at exactly the debt, and forfeits only below it, when the Quote cannot be validated", async () => {
      const at = await discovered();
      await quoteFor(at, { price: 20_200_000n, expiresAt: T0 + 5_000, key: await generateKeyPair() });
      // after the recovery time, when a price that covers the debt is enough
      at.now = T0 + 3_100;
      await at.bot.tick();
      expect(at.sent).toHaveLength(1);
      const under = await discovered();
      await quoteFor(under, { price: 20_199_999n, expiresAt: T0 + 5_000, key: await generateKeyPair() });
      under.now = SEND;
      await under.bot.tick();
      expect(under.sent).toHaveLength(0);
    });
  });

  describe("the first Quote the Bot cannot validate raises an alert at once", () => {
    const kinds: [string, (h: Harness) => Promise<void>, string][] = [
      [
        "a signer that is not the policy's",
        async (h) => quoteFor(h, { price: 50_000_000n, expiresAt: T0 + 5_000, key: await generateKeyPair() }),
        "not-signed-by-the-policy-signer",
      ],
      [
        "another Custody",
        async (h) => quoteFor(h, { price: 50_000_000n, expiresAt: T0 + 5_000, custody: CARD_C }),
        "not-for-this-custody",
      ],
      [
        "an unreadable policy",
        async (h) => {
          await quoteFor(h, { price: 50_000_000n, expiresAt: T0 + 5_000 });
          h.policyMissing = true;
        },
        "policy-unreadable",
      ],
    ];

    it.each(kinds)(
      "for %s, at the first attempt, before the forfeiture time",
      async (_name, arrange, why) => {
        const h = await discovered();
        await arrange(h);
        h.now = T0 + 602;
        await h.bot.tick();
        const raised = h.alerts.filter((a) => a.event === "quote-invalid");
        expect(raised).toHaveLength(1);
        expect(raised[0]?.lastReason).toContain(why);
        expect(h.alerts.filter((a) => a.event === "quote-invalid")).toHaveLength(1);
      },
    );

    it("does not alert for a Quote that is only expired or priced at zero, which says nothing about the signer or the policy", async () => {
      const zero = await discovered();
      await quoteFor(zero, { price: 0n, expiresAt: T0 + 5_000 });
      zero.now = T0 + 602;
      await zero.bot.tick();
      expect(zero.alerts.filter((a) => a.event === "quote-invalid")).toHaveLength(0);
      const expired = await discovered();
      await quoteFor(expired, { price: 50_000_000n, expiresAt: T0 + 100 });
      expired.now = T0 + 602;
      await expired.bot.tick();
      expect(expired.alerts.filter((a) => a.event === "quote-invalid")).toHaveLength(0);
    });

    it("alerts once per Loan, not at every attempt", async () => {
      const h = await discovered();
      await quoteFor(h, { price: 20_199_999n, expiresAt: SEND + 900, key: await generateKeyPair() });
      for (const at of [T0 + 602, SEND, SEND + 100_000]) {
        h.now = at;
        await h.bot.tick();
      }
      expect(h.alerts.filter((a) => a.event === "quote-invalid")).toHaveLength(1);
    });
  });
});

describe("the switch counts an unbroken run of unknown answers", () => {
  const WAIT = 86_400;
  const WEEK = 7 * 86_400;

  it("a week of covering Quotes whose Settle fails, then one 503, does not forfeit", async () => {
    const h = await discovered({}, { forfeitWhenUnknownAfterSecs: WAIT });
    h.quote = () => quoteAt("28050000");
    h.sendResult = () => ({ ok: false, error: "simulation failed", programError: "AllowanceExhausted" });
    h.now = T0 + 602;
    await advance(h, SEND + WEEK);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    // the first answer that is unknown starts the run, at the next time the Bot asks
    h.quote = () => unknown("insufficient-float");
    h.sendResult = () => ({ ok: true, signature: "SIG" });
    const first = await h.bot.tick();
    h.now = Math.max(first, h.now + 1);
    await h.bot.tick();
    const startOfRun = h.now;
    expect(h.sent.every((sent) => sent.instructions.length === 3)).toBe(true);
    await advance(h, startOfRun + WAIT - 1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    await advance(h, startOfRun + WAIT);
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
    // it ticks through a simulated week, about 4 s on an idle laptop, so the default 5 s fails it under load
  }, 30_000);

  it("any valid Quote that is not under the debt starts the count again", async () => {
    const h = await discovered({}, { forfeitWhenUnknownAfterSecs: WAIT });
    h.quote = () => unknown("api-down");
    h.now = SEND;
    await h.bot.tick();
    // most of the way to the switch, a covering Quote arrives and its Settle fails
    h.quote = () => quoteAt("28050000");
    h.sendResult = () => ({ ok: false, error: "simulation failed", programError: "AllowanceExhausted" });
    await advance(h, SEND + WAIT - 3_600);
    const resetAt = h.now;
    // then the answers are unknown again: the run starts over from here
    h.quote = () => unknown("api-down");
    h.sendResult = () => ({ ok: true, signature: "SIG" });
    // a day short of the switch counted from the covering Quote, nothing is forfeited, though the first unknown answer is old
    await advance(h, resetAt + WAIT - 1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    // and a run that has gone unbroken for the whole wait since then does forfeit
    await advance(h, resetAt + WAIT + 21_600 + 1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
  });
});

describe("a settle state that cannot be read", () => {
  const unreadable = (h: Harness) => {
    h.settleState = {
      ...h.settleState,
      get: async () => Promise.reject(new Error("the settle state cannot be parsed")),
    };
    h.bot = h.build(BIG);
  };

  it("keeps the Loan tracked, alerts, and does not forfeit it", async () => {
    const h = await Harness.create({}, BIG);
    unreadable(h);
    h.quote = () => noQuote;
    await h.bot.tick();
    expect(h.events("loan-discovered")).toHaveLength(1);
    expect(h.alerts.filter((a) => a.event === "settle-state-unreadable")).toHaveLength(1);
    h.now = SEND;
    await h.bot.tick();
    h.now = SEND + 100_000;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    expect(h.sent).toHaveLength(0);
    expect(h.alerts.filter((a) => a.event === "settle-state-unreadable")).toHaveLength(1);
  });

  it("goes on trying to settle it, since that is harmless, and forfeits once a person has repaired the file", async () => {
    const h = await Harness.create({}, BIG);
    const good = h.settleState;
    unreadable(h);
    h.quote = () => noQuote;
    await h.bot.tick();
    h.now = SEND;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    h.settleState = good;
    h.bot = h.build(BIG);
    h.now = SEND + 100_000;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
  });

  it("stops blocking as soon as the file reads again, without a restart", async () => {
    const h = await Harness.create({}, BIG);
    let broken = true;
    const good = h.settleState;
    h.settleState = {
      ...good,
      get: async (c, n) => (broken ? Promise.reject(new Error("unreadable")) : good.get(c, n)),
    };
    h.bot = h.build(BIG);
    h.quote = () => noQuote;
    await h.bot.tick();
    h.now = SEND;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    broken = false;
    h.now = SEND + 100_000;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
  });
});

describe("the email", () => {
  const LEFT = "ana@example.com";
  const SIG = "A".repeat(64);
  /** The Deadline is T0 + 600; the message waits until 15 minutes after it. */
  const NOTICE_AT = T0 + 600 + 900;
  const leave = async (
    h: Harness,
    options: { loanNumber?: bigint; active?: boolean; createdAt?: number; sig?: string } = {},
  ) => {
    const { loanNumber = 2n, active = true, createdAt = T0, sig = SIG } = options;
    await h.emails.put({
      email: LEFT,
      player: h.player,
      card: CARD,
      loanNumber,
      attestorSignature: sig,
      createdAt,
      state: "pending",
    });
    if (active) await h.emails.activate(CARD, loanNumber, sig);
  };

  it("sends exactly one message once the Deadline is 15 minutes past with the Loan still open, with what is owed and the date", async () => {
    const h = await discovered();
    await leave(h);
    h.now = T0 + 602;
    const wake = await h.bot.tick();
    expect(h.mails).toHaveLength(0);
    // an attempt is scheduled for the moment the message is due
    expect(wake).toBeLessThanOrEqual(NOTICE_AT);
    h.now = NOTICE_AT - 1;
    await h.bot.tick();
    expect(h.mails).toHaveLength(0);
    h.now = NOTICE_AT;
    await h.bot.tick();
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0]?.to).toBe(LEFT);
    expect(h.mails[0]?.text).toContain("$20.20");
    expect(h.mails[0]?.text).toContain("28 November 2026");
    for (const at of [NOTICE_AT + 100, T0 + 5_000, T0 + 100_000]) {
      h.now = at;
      await h.bot.tick();
    }
    expect(h.mails).toHaveLength(1);
    expect((await h.emails.get(CARD, 2n))?.notifiedAt).toBeGreaterThan(0);
  });

  it("does not send a second one after a restart", async () => {
    const h = await discovered();
    await leave(h);
    h.now = NOTICE_AT;
    await h.bot.tick();
    h.bot = h.build(BIG);
    await h.bot.tick();
    h.now = T0 + 5_000;
    await h.bot.tick();
    expect(h.mails).toHaveLength(1);
  });

  it("sends none when no address was left, none when the Settle confirmed, and none for a Loan that cannot be forfeited", async () => {
    const none = await discovered();
    none.now = NOTICE_AT;
    await none.bot.tick();
    expect(none.mails).toHaveLength(0);

    const settled = await Harness.create({}, BIG);
    await leave(settled);
    await settled.bot.tick();
    settled.now = T0 + 602;
    await settled.bot.tick();
    expect(settled.events("loan-settled")).toHaveLength(1);
    expect(settled.mails).toHaveLength(0);

    const v1 = await discovered({ version: 1 });
    await leave(v1);
    v1.now = NOTICE_AT;
    await v1.bot.tick();
    expect(v1.mails).toHaveLength(0);
  });

  it("sends none when the Settle goes through in the 15 minutes", async () => {
    const h = await discovered();
    await leave(h);
    h.now = T0 + 602;
    await h.bot.tick();
    h.quote = () => quoteAt("28050000");
    h.now = NOTICE_AT - 100;
    await h.bot.tick();
    expect(h.events("loan-settled")).toHaveLength(1);
    h.now = NOTICE_AT + 100;
    await h.bot.tick();
    expect(h.mails).toHaveLength(0);
  });

  it("never uses a record that is still pending: the Player may never have signed that Draw", async () => {
    const h = await discovered();
    await leave(h, { active: false });
    h.now = NOTICE_AT;
    await h.bot.tick();
    expect(h.mails).toHaveLength(0);
  });

  describe("a record becomes active only for the exact Draw that landed", () => {
    it("activates the one whose attested signature is in the landed transaction and discards the others", async () => {
      const h = await Harness.create({}, { discoveryIntervalSecs: 100 });
      await leave(h, { active: false, sig: "A".repeat(64) });
      await h.emails.put({
        email: "mallory@example.com",
        player: h.player,
        card: CARD,
        loanNumber: 2n,
        attestorSignature: "B".repeat(64),
        createdAt: T0,
        state: "pending",
      });
      h.landed.add("A".repeat(64));
      await h.bot.tick();
      expect(await h.emails.get(CARD, 2n)).toMatchObject({ email: LEFT, state: "active" });
      expect(await h.emails.list()).toHaveLength(1);
      expect(h.events("email-activated")).toHaveLength(1);
      expect(
        JSON.stringify(h.logger.records, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
      ).not.toContain("example.com");
    });

    it("discards every pending record when the Loan was drawn by a transaction that is none of them", async () => {
      const h = await Harness.create({}, { discoveryIntervalSecs: 100 });
      await leave(h, { active: false });
      await h.bot.tick();
      expect(await h.emails.list()).toEqual([]);
      expect(await h.emails.get(CARD, 2n)).toBeNull();
    });

    it("keeps a young pending record for a Loan that is not drawn yet, and discards an old one", async () => {
      const young = await Harness.create({}, { discoveryIntervalSecs: 100 });
      young.loans.set(young.loanAddr, { ...young.loanOf(), state: LoanState.Deposited });
      await leave(young, { active: false, createdAt: T0 - 600 });
      young.now = T0 + 130;
      await young.bot.tick();
      expect(await young.emails.list()).toHaveLength(1);

      const old = await Harness.create({}, { discoveryIntervalSecs: 100 });
      old.loans.set(old.loanAddr, { ...old.loanOf(), state: LoanState.Deposited });
      await leave(old, { active: false, createdAt: T0 - 7_200 });
      old.now = T0 + 130;
      await old.bot.tick();
      expect(await old.emails.list()).toEqual([]);
    });
  });

  it("deletes the address when the Loan closes, however it closes", async () => {
    const settled = await Harness.create({}, BIG);
    await leave(settled);
    await settled.bot.tick();
    settled.now = T0 + 602;
    await settled.bot.tick();
    expect(await settled.emails.list()).toEqual([]);

    const forfeitedByUs = await discovered();
    await leave(forfeitedByUs);
    forfeitedByUs.now = SEND;
    await forfeitedByUs.bot.tick();
    expect(forfeitedByUs.events("loan-forfeit-sent")).toHaveLength(1);
    expect(await forfeitedByUs.emails.list()).toEqual([]);

    const other = await Harness.create({}, BIG);
    await leave(other);
    await other.bot.tick();
    other.loans.clear();
    other.now = T0 + 602;
    await other.bot.tick();
    expect(await other.emails.list()).toEqual([]);
  });

  it("removes the records of a Loan that is gone at the next discovery, and keeps one whose Loan is still open", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 120 });
    await leave(h);
    await h.emails.put({
      email: "old@example.com",
      player: h.player,
      card: CARD,
      loanNumber: 1n,
      attestorSignature: "C".repeat(64),
      createdAt: T0,
      state: "active",
    });
    await h.bot.tick();
    h.now = T0 + 130;
    await h.bot.tick();
    expect(await h.emails.get(CARD, 1n)).toBeNull();
    expect(await h.emails.get(CARD, 2n)).not.toBeNull();
  });

  describe("the logging sender is not a sender", () => {
    it("records the message as logged, not sent, once, and never as notified", async () => {
      const h = await discovered();
      h.mailerDelivers = false;
      await leave(h);
      h.now = NOTICE_AT;
      await h.bot.tick();
      const record = await h.emails.get(CARD, 2n);
      expect(record?.loggedAt).toBeGreaterThan(0);
      expect(record?.notifiedAt).toBeUndefined();
      expect(h.events("email-not-sent")).toHaveLength(1);
      expect(h.events("email-sent")).toHaveLength(0);
      h.now = NOTICE_AT + 100_000;
      await h.bot.tick();
      expect(h.events("email-not-sent")).toHaveLength(1);
    });

    it("says at start that nothing is sent, and does not when the sender is real", async () => {
      const logging = await discovered();
      logging.mailerDelivers = false;
      logging.bot = logging.build(BIG);
      await logging.bot.tick();
      expect(logging.events("email-sender-logging-only")).toHaveLength(1);
      expect(logging.events("email-sender-logging-only")[0]).toMatchObject({ level: "warn" });
      const real = await discovered();
      expect(real.events("email-sender-logging-only")).toHaveLength(0);
    });
  });

  describe("a send that may have happened is never repeated", () => {
    it("writes the marker before sending, and alerts when it finds a marker with no result", async () => {
      const h = await discovered();
      await leave(h);
      const active = await h.emails.get(CARD, 2n);
      if (!active) throw new Error("not active");
      await h.emails.update({ ...active, sendingAt: T0 + 700 });
      h.now = NOTICE_AT;
      await h.bot.tick();
      expect(h.mails).toHaveLength(0);
      expect(h.alerts.filter((a) => a.event === "email-send-unresolved")).toHaveLength(1);
      h.now = NOTICE_AT + 100_000;
      await h.bot.tick();
      expect(h.alerts.filter((a) => a.event === "email-send-unresolved")).toHaveLength(1);
    });

    it("keeps the marker when the sender throws, so the next attempt does not send again", async () => {
      const h = await discovered();
      await leave(h);
      let fail = true;
      h.mailerFails = () => fail;
      h.now = NOTICE_AT;
      await h.bot.tick();
      expect(h.events("email-failed")).toHaveLength(1);
      expect((await h.emails.get(CARD, 2n))?.sendingAt).toBeGreaterThan(0);
      fail = false;
      h.now = NOTICE_AT + 100_000;
      await h.bot.tick();
      expect(h.mails).toHaveLength(0);
      expect(h.alerts.filter((a) => a.event === "email-send-unresolved")).toHaveLength(1);
    });

    it("does not send again when the mark after a successful send failed", async () => {
      const h = await discovered();
      await leave(h);
      const real = h.emails;
      let updates = 0;
      h.emails = {
        ...real,
        update: async (record) => {
          updates++;
          if (updates === 2) throw new Error("disk full");
          return real.update(record);
        },
      };
      h.bot = h.build(BIG);
      await h.bot.tick();
      h.now = NOTICE_AT;
      await h.bot.tick();
      h.now = NOTICE_AT + 100_000;
      await h.bot.tick();
      expect(h.mails).toHaveLength(1);
    });
  });

  it("does not hide a failing store: it logs it", async () => {
    const h = await discovered();
    await leave(h);
    h.emails = { ...h.emails, get: async () => Promise.reject(new Error("the store is unreadable")) };
    h.bot = h.build(BIG);
    await h.bot.tick();
    h.now = NOTICE_AT;
    await h.bot.tick();
    expect(h.events("email-store-failed").length).toBeGreaterThan(0);
  });

  it("never puts the address in a log line or an alert", async () => {
    const h = await discovered();
    await leave(h);
    h.mailerFails = () => true;
    for (const at of [T0 + 602, NOTICE_AT, SEND, SEND + 90_000]) {
      h.now = at;
      await h.bot.tick();
    }
    const text = JSON.stringify([h.logger.records, h.alerts], (_, v) =>
      typeof v === "bigint" ? v.toString() : v,
    );
    expect(text).not.toContain(LEFT);
    expect(text).not.toContain("example.com");
  });
});

describe("a Settle that was sent is written down before it is broadcast", () => {
  it("keeps its signature on disk at the moment of the broadcast", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("28050000");
    h.now = T0 + 602;
    await h.bot.tick();
    expect(h.stateAtBroadcast[0]).toEqual({ signature: "BROADCAST1", lastValidBlockHeight: 5n });
  });

  it("is cleared once the Settle is known to have confirmed", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("28050000");
    h.now = T0 + 602;
    await h.bot.tick();
    expect(await h.settleState.get(CARD, 2n)).toBeNull();
  });

  it("an error after the broadcast leaves the Settle unknown: nothing else is sent for the Loan, and it alerts", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("28050000");
    h.sendThrowsAfterBroadcast = true;
    h.now = T0 + 602;
    await h.bot.tick();
    expect(h.alerts.filter((a) => a.event === "settle-not-confirmed")).toHaveLength(1);
    expect(await h.settleState.get(CARD, 2n)).toEqual({ signature: "BROADCAST1", lastValidBlockHeight: 5n });
    h.sendThrowsAfterBroadcast = false;
    h.quote = () => noQuote;
    for (const at of [T0 + 700, SEND, SEND + 90_000]) {
      h.now = at;
      await h.bot.tick();
    }
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
  });

  it("is read again after a restart, so a new Bot does not forfeit over a Settle that may have landed", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("28050000");
    h.sendThrowsAfterBroadcast = true;
    h.now = T0 + 602;
    await h.bot.tick();
    h.sendThrowsAfterBroadcast = false;
    h.quote = () => noQuote;
    h.bot = h.build(BIG);
    h.now = SEND;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    // once the cluster says it never landed, the Loan goes on
    h.statuses.set("BROADCAST1", "failed");
    h.now = SEND + 60;
    await h.bot.tick();
    expect(h.events("loan-forfeit-sent")).toHaveLength(1);
    expect(await h.settleState.get(CARD, 2n)).toBeNull();
  });
});

describe("one Loan that throws does not stop the others", () => {
  it("settles the later Loan, backs the failing one off, alerts once, and does not loop", async () => {
    const h = await discovered();
    const other = CARD_B;
    await h.addLoan(other, { loanNumber: 51n, drawnAt: BigInt(T0 - 900), windowEnd: BigInt(T0 + 3_600) });
    h.bot = h.build(BIG);
    await h.bot.tick();
    h.throwingCards.add(CARD);
    h.quote = () => quoteAt("28050000");
    h.now = T0 + 602;
    const wake = await h.bot.tick();
    // the Loan after the failing one was settled in the same pass
    expect(h.events("loan-settled")).toHaveLength(1);
    expect(h.events("loan-settled")[0]?.fields.card).toBe(other);
    expect(h.events("loan-job-failed")).toHaveLength(1);
    expect(h.alerts.filter((a) => a.event === "loan-job-failed")).toHaveLength(1);
    expect(wake - h.now).toBeGreaterThanOrEqual(15);
    // backoff per Loan: the wait grows and is capped, and the alert is not repeated
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      h.now = wake > h.now ? Math.max(h.now + 1, await h.bot.tick()) : h.now + 1;
    }
    let at = h.now;
    for (let i = 0; i < 6; i++) {
      const next = await h.bot.tick();
      waits.push(next - at);
      at = next;
      h.now = next;
    }
    expect(h.alerts.filter((a) => a.event === "loan-job-failed")).toHaveLength(1);
    expect(Math.max(...waits)).toBeLessThanOrEqual(300);
  });
});
