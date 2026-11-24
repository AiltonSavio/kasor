import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptSettleQuote,
  findClaimTokenAddress,
  forfeitStart,
  getForfeitInstructionDataDecoder,
  getSettleInstructionDataDecoder,
  LoanState,
} from "@card-margin/sdk";
import { address, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { QuoteOutcome } from "../src/cc";
import type { LoanExit } from "../src/chain";
import { Harness, T0 } from "./bot-harness";
import { CARD, CC_PROGRAM, POLICY, REAL_QUOTE, TREASURY_WALLET, USDC_MINT } from "./support";

const BIG = { discoveryIntervalSecs: 100_000_000 };
/** The Loan `Harness.create` makes was drawn at T0 - 900 and its window ends at T0 + 3600: ten days after the Draw wins. */
const START = Number(forfeitStart(BigInt(T0 + 3_600), BigInt(T0 - 900)));
const noQuote: QuoteOutcome = {
  kind: "unavailable",
  cause: "insufficient-float",
  status: 503,
  detail: "INSUFFICIENT_FLOAT",
};
const quoteAt = (price: string): QuoteOutcome => ({
  kind: "quote",
  quote: { ...REAL_QUOTE, price } as unknown as CollectorCryptSettleQuote,
});

const FORFEIT_DISCRIMINATOR = (instructions: readonly Instruction[]) => {
  const data = instructions.at(-1)?.data ?? new Uint8Array();
  return getForfeitInstructionDataDecoder().decode(data);
};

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
  it("does not send `forfeit` one second before the time, and sends it at the time", async () => {
    const h = await discovered();
    h.now = T0 + 602;
    await h.bot.tick();
    h.now = START - 1;
    const wake = await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    expect(wake).toBe(START);
    h.now = START;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(FORFEIT_DISCRIMINATOR(h.sent[0]?.instructions ?? []).expectedLoanNumber).toBe(2n);
  });

  it("moves the Card to the Config's Treasury with the Bot as caller, paying nothing and naming no buyer", async () => {
    const h = await discovered();
    h.now = START;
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
    h.now = START;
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
    const other = POLICY;
    const third = CC_PROGRAM;
    await h.addLoan(other, { loanNumber: 51n, drawnAt: BigInt(T0 - 900), windowEnd: BigInt(T0 + 3_600) });
    await h.addLoan(third, { loanNumber: 52n, drawnAt: BigInt(T0 - 900), windowEnd: BigInt(T0 + 3_600) });
    h.bot = h.build({ ...BIG });
    await h.bot.tick();
    h.now = START;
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
    h.now = START;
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
    under.now = START;
    await under.bot.tick();
    expect(FORFEIT_DISCRIMINATOR(under.sent[0]?.instructions ?? []).expectedLoanNumber).toBe(2n);
    expect(under.events("price-below-debt")).toHaveLength(1);

    const at = await discovered();
    at.quote = () => quoteAt("20200000");
    at.now = START;
    await at.bot.tick();
    expect(at.events("loan-settled")).toHaveLength(1);
  });

  it("does not forfeit while Collector Crypt cannot be asked, and does a day after the time", async () => {
    for (const cause of ["api-down", "rate-limited", "busy"] as const) {
      const h = await discovered();
      h.quote = () => ({ kind: "unavailable", cause, status: 0, detail: "x" });
      h.now = START;
      await h.bot.tick();
      h.now = START + 86_399;
      await h.bot.tick();
      expect(h.sent).toHaveLength(0);
      expect(h.events("forfeit-waiting").length).toBeGreaterThan(0);
      h.now = START + 86_400;
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
      expect(FORFEIT_DISCRIMINATOR(h.sent[0]?.instructions ?? []).expectedLoanNumber).toBe(2n);
    }
  });

  it("does not forfeit a Loan whose Settle fails with a covering Quote: it alerts and keeps trying", async () => {
    const h = await discovered();
    h.quote = () => quoteAt("28050000");
    h.sendResult = () => ({ ok: false, error: "simulation failed", programError: "AllowanceExhausted" });
    h.now = START;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
    expect(h.alerts.filter((a) => a.event === "settle-failed")).toHaveLength(1);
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
    h.now = START;
    await h.bot.tick();
    h.now = START + 60;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-forfeit-sent")).toHaveLength(0);
  });

  it("forfeits once its blockhash expired without it landing", async () => {
    const h = await withUncertainSettle();
    h.statuses.set("UNC", "failed");
    h.now = START;
    await h.bot.tick();
    expect(h.sent).toHaveLength(2);
    expect(FORFEIT_DISCRIMINATOR(h.sent[1]?.instructions ?? []).expectedLoanNumber).toBe(2n);
  });

  it("does not forfeit a Loan whose Settle did confirm, and says how it ended", async () => {
    const h = await withUncertainSettle();
    h.statuses.set("UNC", "confirmed");
    h.loans.clear();
    h.exit = { kind: "settled", signature: "UNC", caller: h.signer.address, price: 28_050_000n };
    h.now = START;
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
    h.now = START;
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
    h.now = START;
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
    h.now = START;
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

describe("the email", () => {
  const LEFT = "ana@example.com";
  const record = (h: Harness, loanNumber = 2n) =>
    h.emails.put({ email: LEFT, player: h.player, card: CARD, loanNumber });

  it("sends exactly one message when the Settle due at the Deadline did not confirm, with what is owed and the date", async () => {
    const h = await discovered();
    await record(h);
    h.now = T0 + 602;
    await h.bot.tick();
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0]?.to).toBe(LEFT);
    expect(h.mails[0]?.text).toContain("$20.20");
    expect(h.mails[0]?.text).toContain("28 November 2026");
    for (const at of [T0 + 700, T0 + 5_000, T0 + 100_000]) {
      h.now = at;
      await h.bot.tick();
    }
    expect(h.mails).toHaveLength(1);
    expect((await h.emails.get(CARD, 2n))?.notifiedAt).toBeGreaterThan(0);
  });

  it("does not send a second one after a restart", async () => {
    const h = await discovered();
    await record(h);
    h.now = T0 + 602;
    await h.bot.tick();
    h.bot = h.build(BIG);
    await h.bot.tick();
    h.now = T0 + 5_000;
    await h.bot.tick();
    expect(h.mails).toHaveLength(1);
  });

  it("sends none when no address was left, none before the Deadline, and none when the Settle confirmed", async () => {
    const none = await discovered();
    none.now = T0 + 602;
    await none.bot.tick();
    expect(none.mails).toHaveLength(0);

    const early = await discovered();
    await record(early);
    early.now = T0 + 300;
    await early.bot.tick();
    expect(early.mails).toHaveLength(0);

    const settled = await Harness.create({}, BIG);
    await record(settled);
    await settled.bot.tick();
    settled.now = T0 + 602;
    await settled.bot.tick();
    expect(settled.events("loan-settled")).toHaveLength(1);
    expect(settled.mails).toHaveLength(0);
  });

  it("sends none for a Loan of version 1, which can never be forfeited", async () => {
    const h = await discovered({ version: 1 });
    await record(h);
    h.now = T0 + 602;
    await h.bot.tick();
    expect(h.mails).toHaveLength(0);
  });

  it("deletes the address when the Loan closes, however it closes", async () => {
    const settled = await Harness.create({}, BIG);
    await record(settled);
    await settled.bot.tick();
    settled.now = T0 + 602;
    await settled.bot.tick();
    expect(await settled.emails.get(CARD, 2n)).toBeNull();

    const forfeitedByUs = await discovered();
    await record(forfeitedByUs);
    forfeitedByUs.now = START;
    await forfeitedByUs.bot.tick();
    expect(forfeitedByUs.events("loan-forfeit-sent")).toHaveLength(1);
    expect(await forfeitedByUs.emails.get(CARD, 2n)).toBeNull();

    const other = await Harness.create({}, BIG);
    await record(other);
    await other.bot.tick();
    other.loans.clear();
    other.now = T0 + 602;
    await other.bot.tick();
    expect(await other.emails.get(CARD, 2n)).toBeNull();
  });

  it("removes the record of a Loan that is gone at the next discovery, and keeps one whose Loan is still open", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 120 });
    await record(h, 2n);
    await h.emails.put({ email: "old@example.com", player: h.player, card: CARD, loanNumber: 1n });
    await h.bot.tick();
    h.now = T0 + 130;
    await h.bot.tick();
    expect(await h.emails.get(CARD, 1n)).toBeNull();
    expect(await h.emails.get(CARD, 2n)).not.toBeNull();
  });

  it("logs a failed send without the address, and tries again at the next failed attempt", async () => {
    const h = await discovered();
    await record(h);
    let fail = true;
    h.mailerFails = () => fail;
    h.now = T0 + 602;
    await h.bot.tick();
    expect(h.events("email-failed")).toHaveLength(1);
    expect(h.mails).toHaveLength(0);
    fail = false;
    h.now = T0 + 5_000;
    await h.bot.tick();
    expect(h.mails).toHaveLength(1);
  });

  it("never puts the address in a log line or an alert", async () => {
    const h = await discovered();
    await record(h);
    h.mailerFails = () => true;
    for (const at of [T0 + 602, START, START + 90_000]) {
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
