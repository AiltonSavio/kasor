import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptSettleQuote,
  findClaimTokenAddress,
  getSettleInstructionDataDecoder,
  type Loan,
  LoanState,
} from "@card-margin/sdk";
import { type Address, generateKeyPairSigner, type Instruction, type TransactionSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { type Alert, type BotSettings, SettleBot } from "../src/bot";
import type { CollectorCrypt, QuoteOutcome } from "../src/cc";
import type { BotChain, LoanExit, SendResult } from "../src/chain";
import { type LogRecord, recordingLogger } from "../src/log";
import {
  ata,
  CARD,
  COLLECTION,
  CUSTODY,
  coreAsset,
  devnetConfig,
  loanAddress,
  loanFor,
  POLICY,
  REAL_QUOTE,
  USDC,
  USDC_MINT,
} from "./support";

const T0 = 1_795_000_000;
const FLOOR = 28_050_000n;
const SETTINGS: BotSettings = {
  discoveryIntervalSecs: 120,
  retryBaseSecs: 15,
  retryMaxSecs: 300,
  minBotLamports: 50_000_000n,
  graceRetrySecs: 21_600,
  deadlineSlackSecs: 2,
};

class Harness {
  now = T0;
  loans = new Map<Address, Loan>();
  sent: { feePayer: TransactionSigner; instructions: Instruction[] }[] = [];
  quoteCalls = 0;
  discoveryCalls = 0;
  getLoanCalls = 0;
  alerts: Alert[] = [];
  logger = recordingLogger();
  quote: () => QuoteOutcome = () => ({
    kind: "quote",
    quote: {
      ...REAL_QUOTE,
      price: "28050000",
      treasury: REAL_QUOTE.treasury,
    } as unknown as CollectorCryptSettleQuote,
  });
  sendResult: (n: number) => SendResult = () => ({ ok: true, signature: "SIG" });
  /** Called when a send succeeds: closes the Loan as the program would. */
  discoveryFails = false;
  alertFails = false;
  /** How the Loan ended, as the chain's history would show it; set by a test that ends the Loan. */
  exit: LoanExit | null = null;
  exitFails = false;
  exitAsked: bigint[] = [];
  balance = 1_000_000_000n;
  loanAddr!: Address;
  player!: Address;
  bot!: SettleBot;
  signer!: TransactionSigner;

  static async create(loanOverrides: Partial<Loan> = {}, settings: Partial<BotSettings> = {}) {
    const h = new Harness();
    h.signer = await generateKeyPairSigner();
    h.loanAddr = await loanAddress();
    const player = (await generateKeyPairSigner()).address;
    h.player = player;
    h.loans.set(h.loanAddr, drawnLoan(player, loanOverrides));
    h.bot = h.build(settings);
    return h;
  }

  build(settings: Partial<BotSettings> = {}) {
    const chain: BotChain = {
      getConfig: async () => devnetConfig(this.signer.address),
      getLoan: async (a) => {
        this.getLoanCalls++;
        return this.loans.get(a) ?? null;
      },
      getAccount: async (a) => (a === CARD ? coreAsset(CUSTODY) : null),
      getLatestBlockhash: async () => ({ blockhash: "x" as never, lastValidBlockHeight: 1n }),
      listDrawnLoans: async () => {
        this.discoveryCalls++;
        if (this.discoveryFails) throw new Error("rpc down");
        return [...this.loans]
          .filter(([, l]) => l.state === LoanState.Drawn)
          .map(([address, loan]) => ({ address, loan }));
      },
      exitOf: async (_loan, loanNumber) => {
        this.exitAsked.push(loanNumber);
        if (this.exitFails) throw new Error("history unavailable");
        return this.exit;
      },
      getBalance: async () => this.balance,
      send: async (input) => {
        this.sent.push(input);
        const result = this.sendResult(this.sent.length);
        if (result.ok) this.loans.delete(this.loanAddr);
        return result;
      },
    };
    const cc: CollectorCrypt = {
      buybackWindow: async () => ({ kind: "no-buyback" }),
      requestQuote: async () => {
        this.quoteCalls++;
        return this.quote();
      },
    };
    return new SettleBot({
      chain,
      cc,
      bot: this.signer,
      logger: this.logger,
      settings: { ...SETTINGS, ...settings },
      now: () => this.now,
      random: () => 0.5,
      postAlert: async (alert) => {
        if (this.alertFails) throw new Error("webhook answered 500");
        this.alerts.push(alert);
      },
    });
  }

  at(offset: number) {
    this.now = T0 + offset;
  }
  events(name: string): LogRecord[] {
    return this.logger.records.filter((r) => r.event === name);
  }
}

function drawnLoan(player: Address, overrides: Partial<Loan> = {}): Loan {
  return loanFor(player, {
    state: LoanState.Drawn,
    principal: 20n * USDC,
    fee: 200_000n,
    floor: FLOOR,
    drawnAt: BigInt(T0 - 900),
    deadline: BigInt(T0 + 600),
    windowEnd: BigInt(T0 + 3_600),
    recoveryAt: BigInt(T0 + 3_000),
    ...overrides,
  });
}

describe("waiting for the Deadline", () => {
  it("finds the Loan, asks nothing of Collector Crypt before its Deadline, and wakes at the Deadline", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    const wake = await h.bot.tick();
    expect(h.events("loan-discovered")).toHaveLength(1);
    expect(h.quoteCalls).toBe(0);
    expect(h.sent).toHaveLength(0);
    // the Deadline (plus slack) comes before the next discovery pass
    expect(wake).toBe(T0 + 600 + 2);
    h.at(300);
    expect(await h.bot.tick()).toBe(T0 + 600 + 2);
    expect(h.quoteCalls).toBe(0);
  });

  it("looks for new Loans on a timer when none is due sooner", async () => {
    const h = await Harness.create({ deadline: BigInt(T0 + 5_000), windowEnd: BigInt(T0 + 9_000) });
    expect(await h.bot.tick()).toBe(T0 + 120);
    h.at(60);
    await h.bot.tick();
    expect(h.discoveryCalls).toBe(1);
    h.at(120);
    await h.bot.tick();
    expect(h.discoveryCalls).toBe(2);
  });
});

describe("settling at the Deadline", () => {
  it("requests a Quote for the Custody, builds the Settle with the Bot as fee payer and sends it once", async () => {
    const h = await Harness.create();
    await h.bot.tick();
    h.at(602);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(1);
    expect(h.sent).toHaveLength(1);
    const [sent] = h.sent;
    expect(sent?.feePayer.address).toBe(h.signer.address);
    const programs = sent?.instructions.map((i) => i.programAddress);
    expect(programs).toEqual([
      "ComputeBudget111111111111111111111111111111",
      "Ed25519SigVerify111111111111111111111111111",
      CARD_MARGIN_PROGRAM_ADDRESS,
    ]);
    const settle = sent?.instructions[2];
    const accounts = (settle?.accounts ?? []).map((a) => a.address);
    const loanPlayer = h.player;
    expect(h.loans.get(h.loanAddr)).toBeUndefined();
    expect(accounts).toContain(CARD);
    expect(accounts).toContain(CUSTODY);
    expect(accounts).toContain(COLLECTION);
    expect(accounts).toContain(POLICY);
    expect(accounts).toContain(USDC_MINT);
    expect(accounts).toContain(h.signer.address);
    // a stranger credits the Player's Claim account and never names the Player's own USDC account
    expect(accounts).toContain(await findClaimTokenAddress(loanPlayer, USDC_MINT));
    expect(accounts).not.toContain(await ata(loanPlayer));
    const data = getSettleInstructionDataDecoder().decode(settle?.data ?? new Uint8Array());
    expect(data.expectedLoanNumber).toBe(2n);
    expect(h.events("loan-settled")).toHaveLength(1);
    expect(h.events("loan-settled")[0]?.fields).toMatchObject({ signature: "SIG", price: "28050000" });
    // done: later ticks do nothing about it
    h.at(700);
    await h.bot.tick();
    h.at(2_000);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(1);
    expect(h.sent).toHaveLength(1);
  });

  it("settles at a price exactly equal to the Floor and above it", async () => {
    for (const price of ["28050000", "28050001", "99000000"]) {
      const h = await Harness.create();
      h.quote = () => ({
        kind: "quote",
        quote: { ...REAL_QUOTE, price } as unknown as CollectorCryptSettleQuote,
      });
      await h.bot.tick();
      h.at(602);
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
    }
  });

  it("asks for a fresh Quote on every attempt, so an expired one is never reused", async () => {
    const h = await Harness.create();
    let issued = 0;
    h.quote = () => ({
      kind: "quote",
      quote: { ...REAL_QUOTE, quoteId: String(++issued) } as unknown as CollectorCryptSettleQuote,
    });
    h.sendResult = (n) =>
      n < 3 ? { ok: false, error: "blockhash not found" } : { ok: true, signature: "SIG" };
    await h.bot.tick();
    h.at(602);
    let wake = await h.bot.tick();
    h.now = wake;
    wake = await h.bot.tick();
    h.now = wake;
    await h.bot.tick();
    expect(h.quoteCalls).toBe(3);
    expect(h.sent).toHaveLength(3);
    expect(h.events("loan-settled")).toHaveLength(1);
  });
});

describe("a Quote it could not get", () => {
  const cases: [string, QuoteOutcome, string][] = [
    ["API down", { kind: "unavailable", cause: "api-down", status: 502, detail: "bad gateway" }, "api-down"],
    [
      "float short",
      { kind: "unavailable", cause: "insufficient-float", status: 503, detail: "INSUFFICIENT_FLOAT" },
      "insufficient-float",
    ],
    [
      "Card invalidated",
      { kind: "unavailable", cause: "card-invalid", status: 409, detail: "CARD_INVALID" },
      "card-invalid",
    ],
    [
      "not the holder",
      { kind: "unavailable", cause: "not-owner", status: 403, detail: "NOT_OWNER" },
      "not-owner",
    ],
  ];
  it.each(cases)(
    "%s is logged as its own case and retried later, without sending",
    async (_name, outcome, cause) => {
      const h = await Harness.create();
      h.quote = () => outcome;
      await h.bot.tick();
      h.at(602);
      const wake = await h.bot.tick();
      expect(h.sent).toHaveLength(0);
      expect(h.events("quote-unavailable")).toHaveLength(1);
      expect(h.events("quote-unavailable")[0]?.fields).toMatchObject({ cause, card: CARD });
      // the first retry comes one base delay later (the random source is fixed at the middle: no jitter)
      expect(wake).toBe(T0 + 602 + 15);
      expect(h.alerts).toHaveLength(0);
    },
  );

  it("records which failures need a person: a Card Collector Crypt invalidated is an error, a short float a warning", async () => {
    const h = await Harness.create();
    h.quote = () => ({ kind: "unavailable", cause: "card-invalid", status: 409, detail: "CARD_INVALID" });
    await h.bot.tick();
    h.at(602);
    await h.bot.tick();
    expect(h.events("quote-unavailable")[0]?.level).toBe("error");
    const f = await Harness.create();
    f.quote = () => ({ kind: "unavailable", cause: "insufficient-float", status: 503, detail: "x" });
    await f.bot.tick();
    f.at(602);
    await f.bot.tick();
    expect(f.events("quote-unavailable")[0]?.level).toBe("warn");
  });

  it("backs off, doubling the wait up to the cap", async () => {
    const h = await Harness.create({ windowEnd: BigInt(T0 + 100_000) }, { discoveryIntervalSecs: 1_000_000 });
    h.quote = () => ({ kind: "unavailable", cause: "api-down", status: 0, detail: "x" });
    await h.bot.tick();
    h.at(602);
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const wake = await h.bot.tick();
      waits.push(wake - h.now);
      h.now = wake;
    }
    expect(waits).toEqual([15, 30, 60, 120, 240, 300, 300, 300]);
  });

  it("does not hammer Collector Crypt: an hour of an API that is down costs a few dozen requests", async () => {
    const h = await Harness.create({ deadline: BigInt(T0), windowEnd: BigInt(T0 + 3_600) });
    h.quote = () => ({ kind: "unavailable", cause: "api-down", status: 0, detail: "x" });
    await h.bot.tick();
    h.now = T0 + 2;
    while (h.now < T0 + 3_700) {
      const wake = await h.bot.tick();
      h.now = Math.max(wake, h.now + 1);
    }
    expect(h.quoteCalls).toBeGreaterThanOrEqual(5);
    expect(h.quoteCalls).toBeLessThanOrEqual(25);
  });
});

describe("a price below the Floor", () => {
  const below = (price: string) => () => ({
    kind: "quote" as const,
    quote: { ...REAL_QUOTE, price } as unknown as CollectorCryptSettleQuote,
  });

  it("before the recovery time does not settle, says so, and tries again later", async () => {
    const h = await Harness.create();
    h.quote = below("28049999");
    await h.bot.tick();
    h.at(602);
    const wake = await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    expect(h.events("price-below-floor")).toHaveLength(1);
    expect(h.events("price-below-floor")[0]?.fields).toMatchObject({
      price: "28049999",
      floor: FLOOR,
      recovering: false,
    });
    expect(wake).toBe(T0 + 602 + 15);
    // the price recovers
    h.quote = below("28050000");
    h.now = wake;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });

  it("waits no longer than the recovery time to look again", async () => {
    const h = await Harness.create({ recoveryAt: BigInt(T0 + 610) }, { discoveryIntervalSecs: 1_000_000 });
    h.quote = below("28049999");
    await h.bot.tick();
    h.at(602);
    expect(await h.bot.tick()).toBe(T0 + 610);
  });

  it("from the recovery time settles at any price that covers principal plus fee, and not below it", async () => {
    const h = await Harness.create({ recoveryAt: BigInt(T0 + 610) }, { discoveryIntervalSecs: 1_000_000 });
    h.quote = below("20200000"); // exactly principal 20 + fee 0.2
    await h.bot.tick();
    h.at(609);
    await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    h.at(610);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-settled")[0]?.fields).toMatchObject({ price: "20200000", recovering: true });

    const low = await Harness.create({ recoveryAt: BigInt(T0 + 610) }, { discoveryIntervalSecs: 1_000_000 });
    low.quote = below("20199999");
    await low.bot.tick();
    low.at(700);
    await low.bot.tick();
    expect(low.sent).toHaveLength(0);
    expect(low.events("price-below-debt")).toHaveLength(1);
  });
});

describe("a transaction that failed", () => {
  it("is logged with the program's error name, and retried", async () => {
    const h = await Harness.create();
    h.sendResult = (n) =>
      n === 1
        ? { ok: false, error: "simulation failed", programError: "OnlyPlayerBeforeDeadline" }
        : { ok: true, signature: "SIG2" };
    await h.bot.tick();
    h.at(602);
    const wake = await h.bot.tick();
    expect(h.events("settle-failed")).toHaveLength(1);
    expect(h.events("settle-failed")[0]?.fields).toMatchObject({ programError: "OnlyPlayerBeforeDeadline" });
    expect(wake).toBe(T0 + 602 + 15);
    h.now = wake;
    await h.bot.tick();
    expect(h.events("loan-settled")[0]?.fields).toMatchObject({ signature: "SIG2" });
  });

  it("warns when the Bot's balance is too low to pay for the next try", async () => {
    const h = await Harness.create();
    h.balance = 1_000n;
    h.sendResult = () => ({ ok: false, error: "insufficient funds for fee" });
    await h.bot.tick();
    h.at(602);
    await h.bot.tick();
    expect(h.events("bot-balance-low").map((e) => e.fields.when)).toEqual(["start", "after-failed-send"]);
  });
});

describe("a Loan someone else already closed", () => {
  it("is dropped without a Quote when the Player reclaimed or settled before the Deadline", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    await h.bot.tick();
    h.loans.clear();
    h.at(602);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(0);
    expect(h.sent).toHaveLength(0);
    expect(h.events("loan-closed-by-other")).toHaveLength(1);
    expect(h.alerts).toHaveLength(0);
    h.at(700);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(0);
  });

  it("is noticed when a send fails because the Loan closed in the meantime", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    h.sendResult = () => {
      h.loans.clear();
      return { ok: false, error: "simulation failed", programError: "AccountNotInitialized" };
    };
    await h.bot.tick();
    h.at(602);
    await h.bot.tick();
    expect(h.events("loan-closed-by-other")).toHaveLength(1);
    expect(h.events("settle-failed")).toHaveLength(0);
    h.at(700);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(1);
  });

  it("is dropped at the next discovery pass when it is gone from the program's open Loans", async () => {
    const h = await Harness.create({ deadline: BigInt(T0 + 5_000), windowEnd: BigInt(T0 + 9_000) });
    await h.bot.tick();
    h.loans.clear();
    h.at(120);
    await h.bot.tick();
    expect(h.events("loan-closed-by-other")).toHaveLength(1);
  });
});

describe("a Loan whose number changed", () => {
  it("drops the job and asks for no Quote when the Card now has a newer Loan, then picks the new one up", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    await h.bot.tick();
    const old = h.loans.get(h.loanAddr);
    if (!old) throw new Error("no Loan");
    h.loans.set(h.loanAddr, {
      ...old,
      loanNumber: 9n,
      deadline: BigInt(T0 + 5_000),
      recoveryAt: BigInt(T0 + 8_000),
    });
    h.at(602);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(0);
    expect(h.sent).toHaveLength(0);
    expect(h.events("loan-number-changed")).toHaveLength(1);
    expect(h.events("loan-number-changed")[0]?.fields).toMatchObject({ expected: 2n, found: 9n });
  });

  it("settles with the Loan number it discovered, on every retry", async () => {
    const h = await Harness.create();
    h.sendResult = (n) => (n < 2 ? { ok: false, error: "x" } : { ok: true, signature: "S" });
    await h.bot.tick();
    h.at(602);
    const wake = await h.bot.tick();
    h.now = wake;
    await h.bot.tick();
    const numbers = h.sent.map(
      (s) =>
        getSettleInstructionDataDecoder().decode(s.instructions[2]?.data ?? new Uint8Array())
          .expectedLoanNumber,
    );
    expect(numbers).toEqual([2n, 2n]);
  });
});

describe("a Loan it could not settle before the window ends", () => {
  it("raises one alert at the window's end, in the log and to the webhook, and goes on asking a few times a day", async () => {
    const h = await Harness.create(
      { deadline: BigInt(T0 + 100), windowEnd: BigInt(T0 + 1_000) },
      { graceRetrySecs: 3_600, discoveryIntervalSecs: 1_000_000 },
    );
    h.quote = () => ({
      kind: "unavailable",
      cause: "insufficient-float",
      status: 503,
      detail: "INSUFFICIENT_FLOAT",
    });
    await h.bot.tick();
    h.now = T0 + 102;
    while (h.now < T0 + 1_000) {
      const wake = await h.bot.tick();
      h.now = Math.min(Math.max(wake, h.now + 1), T0 + 1_000);
    }
    await h.bot.tick();
    expect(h.alerts).toHaveLength(1);
    expect(h.alerts[0]).toMatchObject({
      event: "unsettled-at-window-end",
      card: CARD,
      windowEnd: T0 + 1_000,
      lastReason: "insufficient-float",
    });
    expect(h.events("unsettled-at-window-end")).toHaveLength(1);
    expect(h.events("unsettled-at-window-end")[0]?.level).toBe("error");
    // the Grace Period: one attempt an hour here (a few a day by default), never a tight loop, and no second alert
    const calls = h.quoteCalls;
    let wake = await h.bot.tick();
    expect(wake - h.now).toBeLessThanOrEqual(3_600);
    for (let i = 0; i < 24; i++) {
      h.now = Math.max(wake, h.now + 1);
      wake = await h.bot.tick();
    }
    expect(h.quoteCalls - calls).toBeGreaterThanOrEqual(20);
    expect(h.quoteCalls - calls).toBeLessThanOrEqual(26);
    expect(h.alerts).toHaveLength(1);
  });

  it("settles in the Grace Period when Collector Crypt pays late", async () => {
    const h = await Harness.create(
      { deadline: BigInt(T0 + 100), windowEnd: BigInt(T0 + 1_000), recoveryAt: BigInt(T0 + 400) },
      { graceRetrySecs: 3_600, discoveryIntervalSecs: 1_000_000 },
    );
    h.quote = () => ({ kind: "unavailable", cause: "insufficient-float", status: 503, detail: "x" });
    await h.bot.tick();
    h.now = T0 + 1_000;
    await h.bot.tick();
    expect(h.alerts).toHaveLength(1);
    // two days after the window ended the buyback answers again
    h.quote = () => ({
      kind: "quote",
      quote: { ...REAL_QUOTE, price: "28050000" } as unknown as CollectorCryptSettleQuote,
    });
    h.now = T0 + 1_000 + 2 * 86_400;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-settled")).toHaveLength(1);
    expect(h.alerts).toHaveLength(1);
  });

  it("never schedules a retry past the window's end", async () => {
    const h = await Harness.create(
      { deadline: BigInt(T0 + 100), windowEnd: BigInt(T0 + 130) },
      { discoveryIntervalSecs: 1_000_000 },
    );
    h.quote = () => ({ kind: "unavailable", cause: "api-down", status: 0, detail: "x" });
    await h.bot.tick();
    h.now = T0 + 102;
    await h.bot.tick();
    h.now = T0 + 117;
    const wake = await h.bot.tick();
    expect(wake).toBe(T0 + 130);
  });

  it("alerts even when the Bot only starts after the window has ended", async () => {
    const h = await Harness.create({ deadline: BigInt(T0 - 5_000), windowEnd: BigInt(T0 - 10) });
    await h.bot.tick();
    expect(h.alerts).toHaveLength(1);
    // one attempt, then the Grace Period's slow cadence
    expect(h.quoteCalls).toBe(1);
  });

  it("logs a webhook that fails instead of crashing", async () => {
    const h = await Harness.create({ deadline: BigInt(T0 - 5_000), windowEnd: BigInt(T0 - 10) });
    h.alertFails = true;
    await expect(h.bot.tick()).resolves.toBeTypeOf("number");
    expect(h.events("unsettled-at-window-end")).toHaveLength(1);
    expect(h.events("alert-delivery-failed")).toHaveLength(1);
  });
});

describe("running", () => {
  it("survives a failed discovery pass and keeps what it already knew", async () => {
    const h = await Harness.create({ deadline: BigInt(T0 + 5_000), windowEnd: BigInt(T0 + 9_000) });
    await h.bot.tick();
    h.discoveryFails = true;
    h.at(120);
    const wake = await h.bot.tick();
    expect(h.events("discovery-failed")).toHaveLength(1);
    expect(wake).toBeGreaterThan(h.now);
    h.discoveryFails = false;
    h.at(5_002);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
  });

  it("run() sleeps until the next wake-up and stops when told to", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    const controller = new AbortController();
    const sleeps: number[] = [];
    await h.bot.run(controller.signal, async (seconds) => {
      sleeps.push(seconds);
      h.now += seconds;
      if (h.sent.length > 0) controller.abort();
    });
    expect(sleeps[0]).toBe(602);
    expect(h.sent).toHaveLength(1);
  });
});

describe("a Loan sold in a Default Sale", () => {
  const sold: LoanExit = {
    kind: "default-sold",
    signature: "SALE",
    buyer: "BuYeR11111111111111111111111111111111111111" as never,
    price: 40_000_000n,
    toPool: 20_200_000n,
    toPlayer: 19_800_000n,
  };

  it("is finished, not an error, when it was sold before the Bot looked at it at its Deadline", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    await h.bot.tick();
    h.loans.clear();
    h.exit = sold;
    h.at(602);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(0);
    expect(h.sent).toHaveLength(0);
    expect(h.events("loan-default-sold")).toHaveLength(1);
    expect(h.events("loan-default-sold")[0]).toMatchObject({ level: "info" });
    expect(h.events("loan-default-sold")[0]?.fields).toMatchObject({
      buyer: sold.buyer,
      price: 40_000_000n,
      signature: "SALE",
    });
    expect(h.events("loan-closed-by-other")).toHaveLength(0);
    expect(h.events("settle-failed")).toHaveLength(0);
    expect(h.alerts).toHaveLength(0);
    h.at(10_000);
    await h.bot.tick();
    expect(h.quoteCalls).toBe(0);
  });

  it("is noticed when the sale lands while the Bot's own Settle is failing, and not retried", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    h.sendResult = () => {
      h.loans.clear();
      h.exit = sold;
      return { ok: false, error: "simulation failed", programError: "AccountNotInitialized" };
    };
    await h.bot.tick();
    h.at(602);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-default-sold")).toHaveLength(1);
    expect(h.events("settle-failed")).toHaveLength(0);
    h.at(5_000);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.quoteCalls).toBe(1);
  });

  it("ends the retries of a Loan whose window already ended and was alerted, when it is sold", async () => {
    const h = await Harness.create(
      { deadline: BigInt(T0 + 100), windowEnd: BigInt(T0 + 1_000) },
      { graceRetrySecs: 3_600, discoveryIntervalSecs: 1_000_000 },
    );
    h.quote = () => ({ kind: "unavailable", cause: "insufficient-float", status: 503, detail: "x" });
    await h.bot.tick();
    h.now = T0 + 1_000;
    await h.bot.tick();
    expect(h.alerts).toHaveLength(1);
    const calls = h.quoteCalls;
    h.loans.clear();
    h.exit = sold;
    h.now = T0 + 1_000 + 8 * 86_400;
    await h.bot.tick();
    expect(h.events("loan-default-sold")).toHaveLength(1);
    expect(h.quoteCalls).toBe(calls);
    h.now += 86_400;
    await h.bot.tick();
    expect(h.quoteCalls).toBe(calls);
    expect(h.alerts).toHaveLength(1);
  });

  it("is also named when discovery finds the Loan gone", async () => {
    const h = await Harness.create({ deadline: BigInt(T0 + 5_000), windowEnd: BigInt(T0 + 9_000) });
    await h.bot.tick();
    h.loans.clear();
    h.exit = sold;
    h.at(120);
    await h.bot.tick();
    expect(h.events("loan-default-sold")).toHaveLength(1);
  });

  it("asks for the exit of the Loan number it tracked", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    await h.bot.tick();
    h.loans.clear();
    h.at(602);
    await h.bot.tick();
    expect(h.exitAsked).toEqual([2n]);
  });

  it("names the other ways a Loan can end, and falls back when the history cannot be read", async () => {
    for (const [exit, event] of [
      [{ kind: "settled", signature: "S", caller: "x" as never, price: 1n }, "loan-settled-by-other"],
      [{ kind: "reclaimed", signature: "R" }, "loan-reclaimed"],
      [null, "loan-closed-by-other"],
    ] as const) {
      const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
      await h.bot.tick();
      h.loans.clear();
      h.exit = exit as LoanExit | null;
      h.at(602);
      await h.bot.tick();
      expect(h.events(event)).toHaveLength(1);
    }
    const h = await Harness.create({}, { discoveryIntervalSecs: 1_000_000 });
    await h.bot.tick();
    h.loans.clear();
    h.exitFails = true;
    h.at(602);
    await h.bot.tick();
    expect(h.events("loan-closed-by-other")).toHaveLength(1);
    expect(h.quoteCalls).toBe(0);
  });
});
